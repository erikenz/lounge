import type {
  ChannelRegistry,
  InvocableChannelKeys,
  PayloadOf,
  ResponseOf,
  SubscribableChannelKeys,
} from "./channels";
import type { IpcFailure } from "./errors";
import {
  createFailure,
  formatIssues,
  IpcBridgeError,
  ipcResultSchema,
  messageFromError,
} from "./errors";

/**
 * The `ipcRenderer` surface the preload API needs. Electron's real
 * `ipcRenderer` satisfies this structurally, which is why `@lounge/ipc` never
 * imports `electron`.
 *
 * There is deliberately no `send`: every renderer->main call is an `invoke`
 * answered with a validated envelope, keyed by a registry channel.
 */
export interface IpcRendererLike {
  readonly invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  readonly on: (channel: string, listener: IpcRendererListener) => void;
  readonly removeListener: (
    channel: string,
    listener: IpcRendererListener
  ) => void;
}

/** An `ipcRenderer.on` listener, narrowed to the arguments the API reads. */
export type IpcRendererListener = (event: unknown, payload: unknown) => void;

/** Disposes a subscription. Safe to call more than once. */
export type Unsubscribe = () => void;

/**
 * Options for {@link createPreloadApi}, all optional.
 */
export interface PreloadApiOptions<
  TRegistry extends ChannelRegistry = ChannelRegistry,
> {
  /**
   * The registry channel that records subscriptions with main.
   *
   * When set, every `subscribe()` fires a `subscribe` command on it and the
   * returned `unsubscribe()` fires the matching `unsubscribe`, so main can aim
   * a pushed channel at the windows that actually listen. Both calls are
   * fire-and-forget: a refusal is only a missed delivery narrowing, and the
   * origin trust that decides who may receive at all is enforced in main
   * regardless of what any renderer reports.
   */
  readonly subscriptionChannel?: InvocableChannelKeys<TRegistry>;
}

/**
 * The whitelisted renderer-facing API.
 *
 * It has exactly three members — the channel whitelist, `invoke` and
 * `subscribe` — and both methods accept registry channel names only. Exposing
 * it through `contextBridge` cannot hand the page a general-purpose IPC pipe.
 */
export interface PreloadApi<TRegistry extends ChannelRegistry> {
  /** Every channel name in the registry, frozen. */
  readonly channels: readonly (keyof TRegistry)[];
  /**
   * Invokes a `renderer->main` channel. The payload is validated before it
   * leaves, the answer envelope is validated on arrival, and the response is
   * validated against the channel's `response` schema.
   *
   * @throws {IpcBridgeError} with a structured `failure` on any refusal.
   */
  readonly invoke: <TChannel extends InvocableChannelKeys<TRegistry>>(
    channel: TChannel,
    payload: PayloadOf<TRegistry[TChannel]>
  ) => Promise<ResponseOf<TRegistry[TChannel]>>;
  /**
   * Subscribes to a `main->renderer` channel. Invalid payloads never reach
   * `onEvent`: they are reported to `onError` as a structured failure.
   *
   * @throws {IpcBridgeError} when the channel is unknown or wrong-direction.
   */
  readonly subscribe: <TChannel extends SubscribableChannelKeys<TRegistry>>(
    channel: TChannel,
    onEvent: (payload: PayloadOf<TRegistry[TChannel]>) => void,
    onError?: (failure: IpcFailure) => void
  ) => Unsubscribe;
}

/**
 * Builds the frozen, whitelisted API a preload exposes to the page.
 *
 * Nothing arbitrary passes through: unknown channels are refused before
 * `ipcRenderer` is touched, outgoing payloads are parsed, incoming envelopes
 * and response bodies are parsed, and every refusal is an {@link IpcBridgeError}
 * carrying the channel, the code and any validation issues.
 */
export const createPreloadApi = <TRegistry extends ChannelRegistry>(
  ipcRenderer: IpcRendererLike,
  registry: TRegistry,
  options?: PreloadApiOptions<TRegistry>
): PreloadApi<TRegistry> => {
  const channels = Object.freeze(Object.keys(registry));

  const invoke = async (
    channel: string,
    payload: unknown
  ): Promise<unknown> => {
    const definition = registry[channel];

    if (definition === undefined) {
      throw new IpcBridgeError(
        createFailure(
          "unknown-channel",
          channel,
          `Channel "${channel}" is not part of the registry.`
        )
      );
    }

    if (definition.direction !== "renderer->main") {
      throw new IpcBridgeError(
        createFailure(
          "wrong-direction",
          channel,
          `Channel "${channel}" is main->renderer and cannot be invoked.`
        )
      );
    }

    const parsedPayload = definition.payload.safeParse(payload);

    if (!parsedPayload.success) {
      throw new IpcBridgeError(
        createFailure(
          "invalid-payload",
          channel,
          `Payload for "${channel}" failed validation.`,
          formatIssues(parsedPayload.error)
        )
      );
    }

    let raw: unknown;

    try {
      raw = await ipcRenderer.invoke(channel, parsedPayload.data);
    } catch (error: unknown) {
      throw new IpcBridgeError(
        createFailure("transport", channel, messageFromError(error))
      );
    }

    const envelope = ipcResultSchema.safeParse(raw);

    if (!envelope.success) {
      throw new IpcBridgeError(
        createFailure(
          "invalid-response",
          channel,
          `Answer for "${channel}" is not a bridge envelope.`,
          formatIssues(envelope.error)
        )
      );
    }

    if (!envelope.data.ok) {
      throw new IpcBridgeError(envelope.data.error);
    }

    const responseSchema = definition.response;

    if (responseSchema === undefined) {
      return undefined;
    }

    const parsedResponse = responseSchema.safeParse(envelope.data.value);

    if (!parsedResponse.success) {
      throw new IpcBridgeError(
        createFailure(
          "invalid-response",
          channel,
          `Response for "${channel}" failed validation.`,
          formatIssues(parsedResponse.error)
        )
      );
    }

    return parsedResponse.data;
  };

  const subscriptionChannel = options?.subscriptionChannel;

  /** Reports one subscription change to main; never throws into the page. */
  const reportSubscription = (
    action: "subscribe" | "unsubscribe",
    channel: string
  ): void => {
    if (subscriptionChannel === undefined) {
      return;
    }
    void invoke(subscriptionChannel as string, { action, channel }).catch(
      () => null
    );
  };

  const subscribe = (
    channel: string,
    onEvent: (payload: unknown) => void,
    onError?: (failure: IpcFailure) => void
  ): Unsubscribe => {
    const definition = registry[channel];

    if (definition === undefined) {
      throw new IpcBridgeError(
        createFailure(
          "unknown-channel",
          channel,
          `Channel "${channel}" is not part of the registry.`
        )
      );
    }

    if (definition.direction !== "main->renderer") {
      throw new IpcBridgeError(
        createFailure(
          "wrong-direction",
          channel,
          `Channel "${channel}" is renderer->main and cannot be subscribed to.`
        )
      );
    }

    const listener: IpcRendererListener = (_event, payload) => {
      const parsedPayload = definition.payload.safeParse(payload);

      if (!parsedPayload.success) {
        onError?.(
          createFailure(
            "invalid-payload",
            channel,
            `Payload for "${channel}" failed validation.`,
            formatIssues(parsedPayload.error)
          )
        );
        return;
      }

      onEvent(parsedPayload.data);
    };

    ipcRenderer.on(channel, listener);
    reportSubscription("subscribe", channel);

    return () => {
      ipcRenderer.removeListener(channel, listener);
      reportSubscription("unsubscribe", channel);
    };
  };

  return Object.freeze({
    channels,
    invoke: invoke as PreloadApi<TRegistry>["invoke"],
    subscribe: subscribe as PreloadApi<TRegistry>["subscribe"],
  });
};
