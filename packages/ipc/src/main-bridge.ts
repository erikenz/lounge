import type { z } from "zod";

import type {
  ChannelRegistry,
  InvocableChannelKeys,
  PayloadOf,
  ResponseOf,
  SubscribableChannelKeys,
} from "./channels";
import type { IpcFailure, IpcRejected, IpcResult } from "./errors";
import { createFailure, formatIssues, messageFromError } from "./errors";

/**
 * The `ipcMain` surface the bridge needs. Electron's real `ipcMain` satisfies
 * this structurally, which is why `@lounge/ipc` never imports `electron`.
 */
export interface IpcMainLike {
  readonly handle: (channel: string, listener: IpcInvokeListener) => void;
}

/** An `ipcMain.handle` listener, narrowed to the arguments the bridge reads. */
export type IpcInvokeListener = (event: unknown, payload: unknown) => unknown;

/**
 * The `webContents` surface the bridge sends on. Passing the target per call
 * keeps the bridge free of window management.
 */
export interface IpcSenderLike {
  readonly send: (channel: string, payload: unknown) => void;
}

/**
 * `void`, spelled as a return type because the linter (rightly) refuses `void`
 * as a free-standing type constituent. Channels without a `response` schema
 * expect their handler to return nothing — but `dispatch` awaits whatever a
 * handler returns, so a handler that does its work asynchronously may hand back
 * a promise of nothing (its failure still lands in the `IpcResult` envelope).
 */
export type NoHandlerResult =
  | ReturnType<() => void>
  | Promise<ReturnType<() => void>>;

/**
 * What a handler must return: the validated response type, or nothing when the
 * channel declares no `response` schema.
 */
export type HandlerResult<TDefinition> = TDefinition extends {
  readonly response: z.ZodType;
}
  ? Promise<ResponseOf<TDefinition>> | ResponseOf<TDefinition>
  : NoHandlerResult;

/**
 * The invoke event, narrowed to the one field an app-level handler may need:
 * the sending `webContents`. Electron's `IpcMainInvokeEvent` satisfies this
 * structurally — the bridge stays Electron-free, and a handler that reads the
 * sender casts it to the slice it trusts. The app's sender policy consults the
 * same event (its `senderFrame`) before the payload is even validated.
 */
export interface IpcInvokeEvent {
  readonly sender?: unknown;
}

/**
 * A handler for one `renderer->main` channel; it receives the parsed payload.
 * Handlers that do not care about the sender simply omit the second argument.
 */
export type InvokeHandler<TDefinition> = (
  payload: PayloadOf<TDefinition>,
  event: IpcInvokeEvent
) => HandlerResult<TDefinition>;

/** The handler table for a registry: one handler per invokable channel. */
export type InvokeHandlers<TRegistry extends ChannelRegistry> = {
  readonly [TChannel in InvocableChannelKeys<TRegistry>]: InvokeHandler<
    TRegistry[TChannel]
  >;
};

/**
 * The main-process side of a registry.
 *
 * Every channel is validated before it reaches a handler, every response is
 * validated before it is returned, and anything the registry does not know
 * about is answered with a structured rejection.
 */
export interface MainBridge<TRegistry extends ChannelRegistry> {
  /**
   * Handles one `renderer->main` message. Exposed for tests and for transports
   * other than `ipcMain`; `ipcMain.handle` is wired to it automatically.
   */
  readonly dispatch: <TChannel extends InvocableChannelKeys<TRegistry>>(
    channel: TChannel,
    payload: PayloadOf<TRegistry[TChannel]>
  ) => Promise<IpcResult<ResponseOf<TRegistry[TChannel]>>>;
  /** Channel names this bridge registered on `ipcMain`, in registry order. */
  readonly registeredChannels: readonly InvocableChannelKeys<TRegistry>[];
  /** Validates a `main->renderer` payload and hands it to `target.send`. */
  readonly send: <TChannel extends SubscribableChannelKeys<TRegistry>>(
    target: IpcSenderLike,
    channel: TChannel,
    payload: PayloadOf<TRegistry[TChannel]>
  ) => IpcResult<undefined>;
  /**
   * Validates a `main->renderer` payload once and sends it to every target.
   *
   * The broadcast half of `send`: one schema validation per push, not one per
   * window, so fanning a snapshot out to N windows validates it exactly once.
   * Validation is still all-or-nothing — a payload that fails never reaches
   * any target.
   */
  readonly sendAll: <TChannel extends SubscribableChannelKeys<TRegistry>>(
    targets: readonly IpcSenderLike[],
    channel: TChannel,
    payload: PayloadOf<TRegistry[TChannel]>
  ) => IpcResult<undefined>;
}

const reject = (error: IpcFailure): IpcRejected => ({ error, ok: false });

/**
 * Wires a registry to `ipcMain` and returns the main-side bridge.
 *
 * Handlers only run for payloads that parsed. A handler that throws, a payload
 * that does not match its schema, a response that does not match its schema and
 * an unknown channel all produce `{ ok: false }` results — never an untyped
 * error thrown across the boundary.
 */
export const createMainBridge = <TRegistry extends ChannelRegistry>(
  ipcMain: IpcMainLike,
  registry: TRegistry,
  handlers: InvokeHandlers<TRegistry>
): MainBridge<TRegistry> => {
  // Widened once here so the runtime lookups below stay plain string lookups
  // while the public surface stays keyed by the registry.
  const handlerTable = handlers as Readonly<
    Record<
      string,
      ((payload: unknown, event?: IpcInvokeEvent) => unknown) | undefined
    >
  >;

  const dispatch = async (
    channel: string,
    payload: unknown,
    event?: IpcInvokeEvent
  ): Promise<IpcResult<unknown>> => {
    const definition = registry[channel];

    if (definition === undefined) {
      return reject(
        createFailure(
          "unknown-channel",
          channel,
          `Channel "${channel}" is not part of the registry.`
        )
      );
    }

    if (definition.direction !== "renderer->main") {
      return reject(
        createFailure(
          "wrong-direction",
          channel,
          `Channel "${channel}" is main->renderer and cannot be invoked.`
        )
      );
    }

    const parsedPayload = definition.payload.safeParse(payload);

    if (!parsedPayload.success) {
      return reject(
        createFailure(
          "invalid-payload",
          channel,
          `Payload for "${channel}" failed validation.`,
          formatIssues(parsedPayload.error)
        )
      );
    }

    const handler = handlerTable[channel];

    if (handler === undefined) {
      return reject(
        createFailure(
          "handler-failed",
          channel,
          `No handler is registered for "${channel}".`
        )
      );
    }

    let result: unknown;

    try {
      result = await handler(parsedPayload.data, event ?? {});
    } catch (error: unknown) {
      return reject(
        createFailure("handler-failed", channel, messageFromError(error))
      );
    }

    const responseSchema = definition.response;

    if (responseSchema === undefined) {
      return { ok: true, value: undefined };
    }

    const parsedResponse = responseSchema.safeParse(result);

    if (!parsedResponse.success) {
      return reject(
        createFailure(
          "invalid-response",
          channel,
          `Response from the "${channel}" handler failed validation.`,
          formatIssues(parsedResponse.error)
        )
      );
    }

    return { ok: true, value: parsedResponse.data };
  };

  const sendAll = (
    targets: readonly IpcSenderLike[],
    channel: string,
    payload: unknown
  ): IpcResult<undefined> => {
    const definition = registry[channel];

    if (definition === undefined) {
      return reject(
        createFailure(
          "unknown-channel",
          channel,
          `Channel "${channel}" is not part of the registry.`
        )
      );
    }

    if (definition.direction !== "main->renderer") {
      return reject(
        createFailure(
          "wrong-direction",
          channel,
          `Channel "${channel}" is renderer->main and cannot be sent.`
        )
      );
    }

    const parsedPayload = definition.payload.safeParse(payload);

    if (!parsedPayload.success) {
      return reject(
        createFailure(
          "invalid-payload",
          channel,
          `Payload for "${channel}" failed validation.`,
          formatIssues(parsedPayload.error)
        )
      );
    }

    for (const target of targets) {
      target.send(channel, parsedPayload.data);
    }

    return { ok: true, value: undefined };
  };

  const send = (
    target: IpcSenderLike,
    channel: string,
    payload: unknown
  ): IpcResult<undefined> => sendAll([target], channel, payload);

  const registeredChannels: InvocableChannelKeys<TRegistry>[] = [];

  for (const definition of Object.values(registry)) {
    if (definition.direction !== "renderer->main") {
      continue;
    }

    registeredChannels.push(
      definition.channel as InvocableChannelKeys<TRegistry>
    );
    ipcMain.handle(
      definition.channel,
      // The event rides along: the bridge itself never reads it, but a handler
      // that needs the sender (the app's subscription tracker) does.
      async (event, payload) =>
        await dispatch(definition.channel, payload, event as IpcInvokeEvent)
    );
  }

  return {
    dispatch: dispatch as MainBridge<TRegistry>["dispatch"],
    registeredChannels,
    send: send as MainBridge<TRegistry>["send"],
    sendAll: sendAll as MainBridge<TRegistry>["sendAll"],
  };
};
