import type { IpcFailure, IpcResult } from "../errors";
import { IpcBridgeError } from "../errors";
import type {
  IpcInvokeListener,
  IpcMainLike,
  IpcSenderLike,
} from "../main-bridge";
import type {
  IpcRendererLike,
  IpcRendererListener,
  Unsubscribe,
} from "../preload-api";

/**
 * In-memory stand-ins for Electron's `ipcMain`, `ipcRenderer` and
 * `webContents`. They are wired to each other so a test can drive a full
 * round trip without a browser process.
 */
export interface MockIpcMain extends IpcMainLike {
  /** Live map of registered channels, so a test can prove the whitelist. */
  readonly handlers: ReadonlyMap<string, IpcInvokeListener>;
  readonly removeHandler: (channel: string) => void;
}

export interface MockIpcRenderer extends IpcRendererLike {
  /** Total listeners registered across all channels. */
  readonly listenerCount: () => number;
}

export interface MockIpcPair {
  readonly main: MockIpcMain;
  readonly renderer: MockIpcRenderer;
  /** A `webContents` double: delivers payloads verbatim to renderer listeners. */
  readonly webContents: IpcSenderLike;
}

export const createMockPair = (): MockIpcPair => {
  const handlers = new Map<string, IpcInvokeListener>();
  const listeners = new Map<string, IpcRendererListener[]>();

  const main: MockIpcMain = {
    handle: (channel, listener) => {
      handlers.set(channel, listener);
    },
    handlers,
    removeHandler: (channel) => {
      handlers.delete(channel);
    },
  };

  const invoke = async (
    channel: string,
    payload: unknown
  ): Promise<unknown> => {
    const listener = handlers.get(channel);

    if (listener === undefined) {
      throw new Error(
        `No main-process handler is registered for "${channel}".`
      );
    }

    return await listener({}, payload);
  };

  const on = (channel: string, listener: IpcRendererListener): void => {
    const existing = listeners.get(channel) ?? [];
    listeners.set(channel, [...existing, listener]);
  };

  const removeListener = (
    channel: string,
    listener: IpcRendererListener
  ): void => {
    const existing = listeners.get(channel) ?? [];
    listeners.set(
      channel,
      existing.filter((candidate) => candidate !== listener)
    );
  };

  const listenerCount = (): number => {
    let total = 0;

    for (const channelListeners of listeners.values()) {
      total += channelListeners.length;
    }

    return total;
  };

  const renderer: MockIpcRenderer = {
    invoke,
    listenerCount,
    on,
    removeListener,
  };

  const webContents: IpcSenderLike = {
    send: (channel, payload) => {
      for (const listener of listeners.get(channel) ?? []) {
        listener({}, payload);
      }
    },
  };

  return { main, renderer, webContents };
};

/** A stack-trace-free `dispatch` that accepts any channel name. */
export type RawDispatch = (
  channel: string,
  payload: unknown
) => Promise<IpcResult<unknown>>;

/**
 * Widens a typed `dispatch` for negative tests that must name a channel the
 * registry does not contain.
 */
export const rawDispatch = (bridge: {
  readonly dispatch: unknown;
}): RawDispatch => bridge.dispatch as RawDispatch;

/** A stack-trace-free `send` that accepts any channel name. */
export type RawSend = (
  target: IpcSenderLike,
  channel: string,
  payload: unknown
) => IpcResult<undefined>;

/** Widens a typed `send` for negative tests. */
export const rawSend = (bridge: { readonly send: unknown }): RawSend =>
  bridge.send as RawSend;

/** A stack-trace-free `sendAll` that accepts any channel name and payload. */
export type RawSendAll = (
  targets: readonly IpcSenderLike[],
  channel: string,
  payload: unknown
) => IpcResult<undefined>;

/** Widens a typed `sendAll` for negative tests. */
export const rawSendAll = (bridge: { readonly sendAll: unknown }): RawSendAll =>
  bridge.sendAll as RawSendAll;

/** A stack-trace-free `invoke` that accepts any channel name. */
export type RawInvoke = (channel: string, payload: unknown) => Promise<unknown>;

/** Widens a typed preload `invoke` for negative tests. */
export const rawInvoke = (api: { readonly invoke: unknown }): RawInvoke =>
  api.invoke as RawInvoke;

/** A stack-trace-free `subscribe` that accepts any channel name. */
export type RawSubscribe = (
  channel: string,
  onEvent: (payload: unknown) => void,
  onError?: (failure: IpcFailure) => void
) => Unsubscribe;

/** Widens a typed preload `subscribe` for negative tests. */
export const rawSubscribe = (api: {
  readonly subscribe: unknown;
}): RawSubscribe => api.subscribe as RawSubscribe;

/**
 * Awaits a call that must be refused and returns the thrown
 * {@link IpcBridgeError}. Fails the test if the call resolves or throws
 * something else.
 */
export const captureBridgeError = async (
  promise: Promise<unknown>
): Promise<IpcBridgeError> => {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof IpcBridgeError) {
      return error;
    }

    throw new Error(`Expected an IpcBridgeError, received ${String(error)}`, {
      cause: error,
    });
  }

  throw new Error("Expected the bridge call to reject.");
};
