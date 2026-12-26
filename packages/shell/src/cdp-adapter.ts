/**
 * Electron -> `@lounge/core` seam adapter.
 *
 * The core's `CdpDebuggerLike` / `WebContentsLike` contract is callback-shaped
 * and Electron-free, while Electron's `webContents.debugger` is promise-shaped
 * and throws synchronously. This file is the only place that knows both, so the
 * integration core keeps working against a real Electron target.
 *
 * Mapping table:
 * - `attach(protocolVersion)` throws -> `callback(error)` (an "already attached"
 *   throw is reported as success, see below);
 * - `detach()` throws -> `callback(error)`;
 * - `sendCommand()` returns a promise -> `callback(null, result)` / `callback(error)`;
 * - `on('message' | 'detach', listener)` and `removeListener(...)` -> forwarded
 *   unchanged.
 *
 * No callback is ever required: the core calls `send` without one (and `stop`
 * calls `detach` without one), so an uncalled callback must never throw.
 */

import type {
  CdpDebuggerLike,
  CdpDetachListener,
  CdpMessageListener,
  UntrustedRecord,
  WebContentsLike,
} from "@lounge/core";
import type { WebContents } from "electron";

/**
 * The subset of Electron's `Debugger` this adapter needs, declared
 * structurally so tests can hand-build a fake without Electron's runtime or its
 * event-emitter typings. `toWebContentsLike` passes the real
 * `webContents.debugger`, so `tsc` keeps verifying the two shapes still match.
 */
export interface ElectronDebugger {
  readonly attach: (protocolVersion?: string) => void;
  readonly detach: () => void;
  readonly sendCommand: (
    method: string,
    commandParams?: UntrustedRecord
  ) => Promise<unknown>;
  readonly on: {
    (event: "detach", listener: CdpDetachListener): void;
    (event: "message", listener: CdpMessageListener): void;
  };
  readonly removeListener?: {
    (event: "detach", listener: CdpDetachListener): void;
    (event: "message", listener: CdpMessageListener): void;
  };
  readonly removeAllListeners?: (event?: "detach" | "message") => void;
}

/** Electron throws this when a debugger session already exists on the target. */
const ALREADY_ATTACHED = /already attached/iu;

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export const createDebuggerLike = (
  debuggerApi: ElectronDebugger
): CdpDebuggerLike => {
  const attach: CdpDebuggerLike["attach"] = (protocolVersion, settle) => {
    let failure: Error | null = null;
    try {
      debuggerApi.attach(protocolVersion);
    } catch (error: unknown) {
      const thrown = toError(error);
      // "Already attached" means the session this interceptor wants exists. It
      // is reported as success because a failure would make the core drop its
      // attached flag and never re-issue `Network.enable`, leaving the target
      // silently unobserved for the rest of the run.
      failure = ALREADY_ATTACHED.test(thrown.message) ? null : thrown;
    }
    settle(failure);
  };

  const detach: CdpDebuggerLike["detach"] = (settle) => {
    let failure: Error | null = null;
    try {
      debuggerApi.detach();
    } catch (error: unknown) {
      failure = toError(error);
    }
    settle?.(failure);
  };

  const send: CdpDebuggerLike["send"] = (method, params, settle) => {
    const run = async (): Promise<void> => {
      try {
        const result = await debuggerApi.sendCommand(method, params);
        settle?.(null, result);
      } catch (error: unknown) {
        // Covers both a rejected promise and a synchronous throw from the
        // promise-shaped API; neither may escape this function.
        settle?.(toError(error));
      }
    };
    void run();
  };

  // A single union-typed signature satisfies both of the core's overloads; the
  // listener union is narrowed at the dispatch below.
  const on = (
    event: "detach" | "message",
    listener: CdpDetachListener | CdpMessageListener
  ): void => {
    switch (event) {
      case "message": {
        debuggerApi.on("message", listener);
        break;
      }
      case "detach": {
        debuggerApi.on("detach", listener as CdpDetachListener);
        break;
      }
      default: {
        break;
      }
    }
  };

  const removeListener = (
    event: "detach" | "message",
    listener: CdpDetachListener | CdpMessageListener
  ): void => {
    switch (event) {
      case "message": {
        debuggerApi.removeListener?.("message", listener);
        break;
      }
      case "detach": {
        debuggerApi.removeListener?.("detach", listener as CdpDetachListener);
        break;
      }
      default: {
        break;
      }
    }
  };

  const removeAllListeners = (event?: "detach" | "message"): void => {
    debuggerApi.removeAllListeners?.(event);
  };

  const debuggerLike: CdpDebuggerLike = {
    attach,
    detach,
    on,
    removeAllListeners,
    removeListener,
    send,
  };

  return debuggerLike;
};

/** Wraps a real `webContents` in the structural seam the core consumes. */
export const toWebContentsLike = (
  webContents: WebContents
): WebContentsLike => ({
  debugger: createDebuggerLike(webContents.debugger),
});
