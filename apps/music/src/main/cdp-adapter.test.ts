/**
 * Adapter tests: the promise/throwing Electron debugger is exposed through the
 * core's callback seam. Fakes are hand-built, so no Electron runtime is loaded.
 */

import type { CdpDetachListener, CdpMessageListener } from "@lounge/core";
import { describe, expect, it, vi } from "vitest";

import { createDebuggerLike } from "./cdp-adapter";
import type { ElectronDebugger } from "./cdp-adapter";

interface FakeDebugger {
  readonly api: ElectronDebugger;
  readonly attached: () => string[];
  readonly detachCalls: () => number;
  readonly listeners: {
    detach: CdpDetachListener[];
    message: CdpMessageListener[];
  };
  readonly sent: { method: string; params?: Record<string, unknown> }[];
  readonly removedEvents: (string | undefined)[];
}

interface FakeOptions {
  readonly attachError?: Error;
  readonly send?: (
    method: string,
    params?: Record<string, unknown>
  ) => Promise<unknown>;
  readonly detachError?: Error;
}

const createFakeDebugger = (options: FakeOptions = {}): FakeDebugger => {
  const attached: string[] = [];
  const sent: { method: string; params?: Record<string, unknown> }[] = [];
  const listeners: {
    detach: CdpDetachListener[];
    message: CdpMessageListener[];
  } = {
    detach: [],
    message: [],
  };
  const removedEvents: (string | undefined)[] = [];
  let detachCalls = 0;

  const api: ElectronDebugger = {
    attach: (protocolVersion?: string) => {
      if (options.attachError) {
        throw options.attachError;
      }
      attached.push(protocolVersion ?? "");
    },
    detach: () => {
      detachCalls += 1;
      if (options.detachError) {
        throw options.detachError;
      }
    },
    on: (event, listener) => {
      switch (event) {
        case "message": {
          listeners.message.push(listener as CdpMessageListener);
          break;
        }
        case "detach": {
          listeners.detach.push(listener as CdpDetachListener);
          break;
        }
        default: {
          break;
        }
      }
    },
    removeAllListeners: (event) => {
      removedEvents.push(event);
    },
    sendCommand: (method: string, params?: Record<string, unknown>) => {
      sent.push({ method, params });
      return options.send
        ? options.send(method, params)
        : Promise.resolve({ ok: true });
    },
  };

  return {
    api,
    attached: () => attached,
    detachCalls: () => detachCalls,
    listeners,
    removedEvents,
    sent,
  };
};

const toErrorOf = (spy: ReturnType<typeof vi.fn>): Error | undefined => {
  const [first] = spy.mock.calls[0] ?? [];
  return first instanceof Error ? first : undefined;
};

describe("createDebuggerLike", () => {
  it("maps an attach and calls back without an error", () => {
    const fake = createFakeDebugger();
    const debuggerLike = createDebuggerLike(fake.api);
    const callback = vi.fn();

    debuggerLike.attach("1.3", callback);

    expect(fake.attached()).toEqual(["1.3"]);
    expect(callback).toHaveBeenCalledWith(null);
  });

  it("reports a throwing attach as a callback error", () => {
    const fake = createFakeDebugger({ attachError: new Error("no target") });
    const debuggerLike = createDebuggerLike(fake.api);
    const callback = vi.fn();

    expect(() => debuggerLike.attach("1.3", callback)).not.toThrow();

    expect(callback).toHaveBeenCalledTimes(1);
    const [error] = callback.mock.calls[0] ?? [];
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("no target");
  });

  it("treats an already-attached throw as success", () => {
    // A failure here would make the core drop its attached flag and never send
    // `Network.enable`; the session it wants already exists.
    const fake = createFakeDebugger({
      attachError: new Error("Debugger is already attached to the target"),
    });
    const debuggerLike = createDebuggerLike(fake.api);
    const callback = vi.fn();

    debuggerLike.attach("1.3", callback);

    expect(callback).toHaveBeenCalledWith(null);
  });

  it("delivers a sendCommand result to the callback", async () => {
    const fake = createFakeDebugger({
      send: () => Promise.resolve({ body: "{}", base64Encoded: false }),
    });
    const debuggerLike = createDebuggerLike(fake.api);
    const callback = vi.fn();

    debuggerLike.send("Network.getResponseBody", { requestId: "1" }, callback);
    await Promise.resolve();

    expect(fake.sent).toEqual([
      { method: "Network.getResponseBody", params: { requestId: "1" } },
    ]);
    expect(callback).toHaveBeenCalledWith(null, {
      base64Encoded: false,
      body: "{}",
    });
  });

  it("delivers a sendCommand rejection to the callback", async () => {
    const fake = createFakeDebugger({
      send: () => Promise.reject(new Error("no data found")),
    });
    const debuggerLike = createDebuggerLike(fake.api);
    const callback = vi.fn();

    debuggerLike.send("Network.getResponseBody", { requestId: "1" }, callback);
    await Promise.resolve();

    expect(callback).toHaveBeenCalledTimes(1);
    const [error] = callback.mock.calls[0] ?? [];
    expect((error as Error).message).toBe("no data found");
  });

  it("never throws when send is called without a callback", async () => {
    const fake = createFakeDebugger({
      send: () => Promise.reject(new Error("no data found")),
    });
    const debuggerLike = createDebuggerLike(fake.api);

    expect(() => debuggerLike.send("Network.enable")).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });

  it("maps a synchronous sendCommand throw to the callback", () => {
    const fake = createFakeDebugger();
    const debuggerLike = createDebuggerLike({
      ...fake.api,
      sendCommand: () => {
        throw new Error("detached");
      },
    });
    const callback = vi.fn();

    expect(() =>
      debuggerLike.send("Network.enable", {}, callback)
    ).not.toThrow();
    expect(toErrorOf(callback)?.message).toBe("detached");
  });

  it("swallows a throwing detach when no callback is given", () => {
    const fake = createFakeDebugger({ detachError: new Error("not attached") });
    const debuggerLike = createDebuggerLike(fake.api);

    expect(() => debuggerLike.detach()).not.toThrow();
    expect(fake.detachCalls()).toBe(1);
  });

  it("reports a throwing detach through an optional callback", () => {
    const fake = createFakeDebugger({ detachError: new Error("not attached") });
    const debuggerLike = createDebuggerLike(fake.api);
    const callback = vi.fn();

    debuggerLike.detach(callback);

    expect(toErrorOf(callback)?.message).toBe("not attached");
  });

  it("delegates message listeners to the underlying debugger", () => {
    const fake = createFakeDebugger();
    const debuggerLike = createDebuggerLike(fake.api);
    const listener = vi.fn();

    debuggerLike.on("message", listener);
    fake.listeners.message[0]?.({}, "Network.requestWillBeSent", {
      requestId: "1",
    });

    expect(fake.listeners.message).toHaveLength(1);
    expect(listener).toHaveBeenCalledWith({}, "Network.requestWillBeSent", {
      requestId: "1",
    });
  });

  it("delegates detach listeners and listener removal", () => {
    const fake = createFakeDebugger();
    const debuggerLike = createDebuggerLike(fake.api);
    const listener = vi.fn();

    debuggerLike.on("detach", listener);
    fake.listeners.detach[0]?.({}, "target closed");
    debuggerLike.removeAllListeners?.("message");

    expect(listener).toHaveBeenCalledWith({}, "target closed");
    expect(fake.removedEvents).toEqual(["message"]);
  });
});
