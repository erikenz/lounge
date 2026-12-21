/**
 * Types describing the CDP-facing seam.
 *
 * This package never imports Electron: the app injects the object
 * (`webContents.debugger` and a thin wrapper around `webContents`) and this
 * structural interface is all the interceptor is allowed to know about it.
 */

import type { UntrustedRecord } from "../json";

export type CdpMessageListener = (
  event: unknown,
  method: string,
  params: unknown,
  sessionId?: string
) => void;

export type CdpDetachListener = (event: unknown, reason: string) => void;

/** Overloaded listener registration, as exposed by Electron's Debugger. */
export interface CdpDebuggerListen {
  (event: "message", listener: CdpMessageListener): void;
  (event: "detach", listener: CdpDetachListener): void;
}

/** Overloaded listener removal, as exposed by Electron's Debugger. */
export interface CdpDebuggerRemoveListener {
  (event: "message", listener: CdpMessageListener): void;
  (event: "detach", listener: CdpDetachListener): void;
}

export interface CdpDebuggerLike {
  attach: (
    protocolVersion: string,
    callback: (error?: Error | null) => void
  ) => void;
  detach: (callback?: (error?: Error | null) => void) => void;
  send: (
    method: string,
    params?: UntrustedRecord,
    callback?: (error: Error | null, result?: unknown) => void
  ) => void;
  on: CdpDebuggerListen;
  removeListener: CdpDebuggerRemoveListener;
  /** Kept for Electron seam compatibility; the interceptor removes its own listeners. */
  removeAllListeners?: (event: "message" | "detach") => void;
}

/** Structural stand-in for Electron's `WebContents`. */
export interface WebContentsLike {
  readonly debugger: CdpDebuggerLike;
}
