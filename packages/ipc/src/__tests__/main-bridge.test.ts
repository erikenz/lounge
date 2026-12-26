import { describe, expect, it } from "vitest";
import { z } from "zod";

import { defineChannels } from "../channels";
import type { InvokeHandlers } from "../main-bridge";
import { createMainBridge } from "../main-bridge";
import {
  stateSnapshotSchema,
  videoEventSchema,
  videoHealthSchema,
} from "../schemas";
import { sampleSnapshot, sampleVideoEvent } from "./fixtures";
import { createMockPair, rawDispatch, rawSend, rawSendAll } from "./mock-ipc";

/**
 * The production channels plus `echo`, which answers with a response so the
 * response-validation path is exercised by a real round trip.
 */
const bridgeChannels = defineChannels([
  {
    channel: "video-event",
    direction: "renderer->main",
    payload: videoEventSchema,
  },
  {
    channel: "video-health",
    direction: "renderer->main",
    payload: videoHealthSchema,
  },
  {
    channel: "state-snapshot",
    direction: "main->renderer",
    payload: stateSnapshotSchema,
  },
  {
    channel: "echo",
    direction: "renderer->main",
    payload: z.strictObject({ value: z.number() }),
    response: z.strictObject({ doubled: z.number() }),
  },
]);

type EchoHandler = (value: number) => { doubled: number };

const createHandlers = (
  double: EchoHandler
): InvokeHandlers<typeof bridgeChannels> => ({
  echo: ({ value }) => double(value),
  "video-event": () => {},
  "video-health": () => {},
});

const setup = () => {
  const pair = createMockPair();
  const bridge = createMainBridge(
    pair.main,
    bridgeChannels,
    createHandlers((value) => ({ doubled: value * 2 }))
  );

  return { bridge, pair };
};

describe(createMainBridge, () => {
  it("registers a handler for renderer->main channels only", () => {
    const { bridge, pair } = setup();

    expect([...pair.main.handlers.keys()]).toStrictEqual([
      "video-event",
      "video-health",
      "echo",
    ]);
    expect(bridge.registeredChannels).toStrictEqual([
      "video-event",
      "video-health",
      "echo",
    ]);
    expect(pair.main.handlers.has("state-snapshot")).toBe(false);
  });

  it("round-trips an invoke and validates the response", async () => {
    const { bridge } = setup();

    const answered = await bridge.dispatch("echo", { value: 21 });
    const noResponse = await bridge.dispatch("video-event", sampleVideoEvent);

    expect(answered).toStrictEqual({ ok: true, value: { doubled: 42 } });
    expect(noResponse).toStrictEqual({ ok: true, value: undefined });
  });

  it("refuses a channel the registry does not contain", async () => {
    const { bridge, pair } = setup();

    const result = await rawDispatch(bridge)("delete-everything", {});

    expect(result).toMatchObject({
      error: { channel: "delete-everything", code: "unknown-channel" },
      ok: false,
    });
    expect(pair.main.handlers.has("delete-everything")).toBe(false);
  });

  it("refuses a main->renderer channel on the invoke path", async () => {
    const { bridge } = setup();

    const result = await rawDispatch(bridge)("state-snapshot", sampleSnapshot);

    expect(result).toMatchObject({
      error: { code: "wrong-direction" },
      ok: false,
    });
  });

  it("refuses a payload that violates the zod schema", async () => {
    const { bridge } = setup();

    const result = await rawDispatch(bridge)("video-health", { hooked: "yes" });

    expect(result).toMatchObject({
      error: { channel: "video-health", code: "invalid-payload" },
      ok: false,
    });

    if (result.ok) {
      throw new Error("expected a rejection");
    }

    expect(result.error.issues).toStrictEqual([
      "hooked: Invalid input: expected boolean, received string",
    ]);
  });

  it("refuses a handler response that violates the response schema", async () => {
    const pair = createMockPair();
    const bridge = createMainBridge(
      pair.main,
      bridgeChannels,
      createHandlers((value) => ({ doubled: value * Number.NaN }))
    );

    const result = await bridge.dispatch("echo", { value: 2 });

    expect(result).toMatchObject({
      error: { channel: "echo", code: "invalid-response" },
      ok: false,
    });
  });

  it("turns a throwing handler into a structured handler-failed rejection", async () => {
    const pair = createMockPair();
    const bridge = createMainBridge(
      pair.main,
      bridgeChannels,
      createHandlers(() => {
        throw new Error("core state machine is unavailable");
      })
    );

    const result = await bridge.dispatch("echo", { value: 1 });

    expect(result).toMatchObject({
      error: {
        channel: "echo",
        code: "handler-failed",
        message: "core state machine is unavailable",
      },
      ok: false,
    });
  });

  it("sends a validated main->renderer payload", () => {
    const { bridge, pair } = setup();

    const result = bridge.send(
      pair.webContents,
      "state-snapshot",
      sampleSnapshot
    );

    expect(result).toStrictEqual({ ok: true, value: undefined });
  });

  it("refuses an invalid main->renderer payload before sending", () => {
    const { bridge, pair } = setup();

    const result = rawSend(bridge)(pair.webContents, "state-snapshot", {
      ...sampleSnapshot,
      track: { title: "missing everything else" },
    });

    expect(result).toMatchObject({
      error: { channel: "state-snapshot", code: "invalid-payload" },
      ok: false,
    });
  });

  it("refuses to send on a renderer->main channel", () => {
    const { bridge, pair } = setup();

    const result = rawSend(bridge)(
      pair.webContents,
      "video-event",
      sampleVideoEvent
    );

    expect(result).toMatchObject({
      error: { code: "wrong-direction" },
      ok: false,
    });
  });

  it("hands the invoke event to handlers that read the sender", async () => {
    const pair = createMockPair();
    const seen: unknown[] = [];
    const bridge = createMainBridge(pair.main, bridgeChannels, {
      echo: ({ value }, event) => {
        seen.push(event.sender);
        return { doubled: value * 2 };
      },
      "video-event": () => {},
      "video-health": () => {},
    });

    // Through the registered ipcMain listener, the way Electron delivers it.
    const listener = pair.main.handlers.get("echo");

    expect(listener).toBeDefined();

    const answered = await listener?.({ sender: "wc-1" }, { value: 2 });

    expect(answered).toStrictEqual({ ok: true, value: { doubled: 4 } });
    expect(seen).toStrictEqual(["wc-1"]);
    expect(bridge).toBeDefined();
  });

  it("validates a broadcast once and fans it out to every target", () => {
    const { bridge, pair } = setup();
    const second: { sent: [channel: string, payload: unknown][] } = {
      sent: [],
    };
    const other = {
      send: (channel: string, payload: unknown) => {
        second.sent.push([channel, payload]);
      },
    };

    const result = bridge.sendAll(
      [pair.webContents, other],
      "state-snapshot",
      sampleSnapshot
    );

    expect(result).toStrictEqual({ ok: true, value: undefined });
    expect(second.sent).toStrictEqual([["state-snapshot", sampleSnapshot]]);
  });

  it("delivers a rejected broadcast to no target at all", () => {
    const { bridge, pair } = setup();
    const other = { send: () => {} };

    const result = rawSendAll(bridge)(
      [pair.webContents, other],
      "state-snapshot",
      { ...sampleSnapshot, track: { title: "missing everything else" } }
    );

    expect(result).toMatchObject({
      error: { channel: "state-snapshot", code: "invalid-payload" },
      ok: false,
    });
  });
});
