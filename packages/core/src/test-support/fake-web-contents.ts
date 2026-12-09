/**
 * Test double for the Electron debugger seam.
 *
 * Kept in `src` (not a `.test.ts` file) so both the interceptor and the
 * integration-core tests drive the same fake CDP transport.
 */

import type {
  CdpDebuggerLike,
  CdpDetachListener,
  CdpMessageListener,
  WebContentsLike,
} from "../cdp/cdp-types";
import type { UntrustedRecord } from "../json";

export interface SentCommand {
  readonly method: string;
  readonly params?: UntrustedRecord;
}

export interface FakeWebContents {
  readonly webContents: WebContentsLike;
  readonly debugger: CdpDebuggerLike;
  attachCalls: () => number;
  detachCalls: () => number;
  isAttached: () => boolean;
  sentCommands: () => readonly SentCommand[];
  sentMethods: () => readonly string[];
  emitMessage: (method: string, params: unknown) => void;
  emitDetach: (reason: string) => void;
  setResponseBody: (body: string | null) => void;
  failAttach: (error: Error | null) => void;
  throwOnAttach: () => void;
}

export const createFakeWebContents = (): FakeWebContents => {
  const sent: SentCommand[] = [];
  let messageListener: CdpMessageListener | null = null;
  let detachListener: CdpDetachListener | null = null;
  let attachCount = 0;
  let detachCount = 0;
  let attached = false;
  let attachError: Error | null = null;
  let attachThrows = false;
  let responseBody: string | null = "{}";

  const debuggerLike: CdpDebuggerLike = {
    attach: (protocolVersion, done) => {
      attachCount += 1;
      if (attachThrows) {
        throw new Error("Debugger is already attached to the target");
      }
      if (attachError) {
        done?.(attachError);
        return;
      }
      attached = true;
      sent.push({ method: "Debugger.attach", params: { protocolVersion } });
      done?.(null);
    },
    detach: (done) => {
      detachCount += 1;
      attached = false;
      done?.(null);
    },
    send: (method, params, done) => {
      sent.push({ method, params });
      if (method === "Network.getResponseBody") {
        if (responseBody === null) {
          done?.(new Error("No data found"));
          return;
        }
        done?.(null, { body: responseBody, base64Encoded: false });
        return;
      }
      done?.(null, {});
    },
    on: ((event: "message" | "detach", listener: never) => {
      if (event === "message") {
        messageListener = listener as CdpMessageListener;
        return;
      }
      detachListener = listener as CdpDetachListener;
    }) as CdpDebuggerLike["on"],
    removeAllListeners: (event) => {
      if (event === "message") {
        messageListener = null;
        return;
      }
      detachListener = null;
    },
  };

  return {
    debugger: debuggerLike,
    webContents: { debugger: debuggerLike },
    attachCalls: () => attachCount,
    detachCalls: () => detachCount,
    isAttached: () => attached,
    sentCommands: () => sent,
    sentMethods: () => sent.map((command) => command.method),
    emitMessage: (method: string, params: unknown) => {
      messageListener?.(null, method, params);
    },
    emitDetach: (reason: string) => {
      detachListener?.(null, reason);
    },
    setResponseBody: (body: string | null) => {
      responseBody = body;
    },
    failAttach: (error: Error | null) => {
      attachError = error;
    },
    throwOnAttach: () => {
      attachThrows = true;
    },
  };
};
