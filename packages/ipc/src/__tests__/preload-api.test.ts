import { describe, expect, it, vi } from "vitest";

import { defineChannels } from "../channels";
import { IpcBridgeError } from "../errors";
import { createMainBridge } from "../main-bridge";
import type { IpcRendererLike } from "../preload-api";
import { createPreloadApi } from "../preload-api";
import {
  stateSnapshotSchema,
  subscriptionCommandSchema,
  videoEventSchema,
  videoHealthSchema,
} from "../schemas";
import { emptySnapshot, sampleSnapshot, sampleVideoEvent } from "./fixtures";
import {
  captureBridgeError,
  createMockPair,
  rawInvoke,
  rawSubscribe,
} from "./mock-ipc";

const preloadChannels = defineChannels([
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
]);

const createSpyRenderer = () => {
  const invokes: string[] = [];
  const pair = createMockPair();
  const renderer: IpcRendererLike = {
    invoke: async (channel, payload) => {
      invokes.push(channel);
      return await pair.renderer.invoke(channel, payload);
    },
    on: pair.renderer.on,
    removeListener: pair.renderer.removeListener,
  };

  return { invokes, pair, renderer };
};

/** A renderer whose `ipcRenderer` answers are entirely under test control. */
const createStaticRenderer = (
  answer: () => Promise<unknown>
): IpcRendererLike => ({
  invoke: answer,
  on: () => {},
  removeListener: () => {},
});

const setup = () => {
  const received: string[] = [];
  const { invokes, pair, renderer } = createSpyRenderer();
  const mainBridge = createMainBridge(pair.main, preloadChannels, {
    "video-event": (payload) => {
      received.push(payload.type);
    },
    "video-health": (payload) => {
      received.push(payload.hooked ? "hooked" : "unhooked");
    },
  });
  const api = createPreloadApi(renderer, preloadChannels);

  return { api, invokes, mainBridge, pair, received, renderer };
};

describe(createPreloadApi, () => {
  it("exposes exactly the registry channels and nothing else", () => {
    const { api } = setup();

    expect(Object.keys(api)).toStrictEqual(["channels", "invoke", "subscribe"]);
    expect(api.channels).toStrictEqual([
      "video-event",
      "video-health",
      "state-snapshot",
    ]);
    expect(Object.isFrozen(api)).toBe(true);
    expect(Object.isFrozen(api.channels)).toBe(true);
  });

  it("round-trips an invoke through the main bridge", async () => {
    const { api, received } = setup();

    await api.invoke("video-event", sampleVideoEvent);

    expect(received).toStrictEqual(["timeupdate"]);
  });

  it("refuses an unknown channel without touching ipcRenderer", async () => {
    const { api, invokes } = setup();

    const error = await captureBridgeError(
      rawInvoke(api)("delete-everything", {})
    );

    expect(error).toBeInstanceOf(IpcBridgeError);
    expect(error.failure).toMatchObject({
      channel: "delete-everything",
      code: "unknown-channel",
    });
    expect(invokes).toStrictEqual([]);
  });

  it("refuses a main->renderer channel on the invoke path", async () => {
    const { api, invokes } = setup();

    const error = await captureBridgeError(
      rawInvoke(api)("state-snapshot", sampleSnapshot)
    );

    expect(error.failure.code).toBe("wrong-direction");
    expect(invokes).toStrictEqual([]);
  });

  it("refuses a payload that violates the zod schema before sending", async () => {
    const { api, invokes } = setup();

    const error = await captureBridgeError(
      rawInvoke(api)("video-event", { currentTime: "twelve", type: "play" })
    );

    expect(error.failure.code).toBe("invalid-payload");
    expect(error.failure.issues).toStrictEqual([
      "currentTime: Invalid input: expected number, received string",
    ]);
    expect(invokes).toStrictEqual([]);
  });

  it("refuses an answer that is not a bridge envelope", async () => {
    const api = createPreloadApi(
      createStaticRenderer(() => Promise.resolve({ doubled: 4 })),
      preloadChannels
    );

    const error = await captureBridgeError(
      api.invoke("video-event", sampleVideoEvent)
    );

    expect(error.failure.code).toBe("invalid-response");
  });

  it("refuses an envelope whose response violates the schema", async () => {
    const api = createPreloadApi(
      createStaticRenderer(() =>
        Promise.resolve({ ok: true, value: { bad: true } })
      ),
      defineChannels([
        {
          channel: "video-event",
          direction: "renderer->main",
          payload: videoEventSchema,
          response: stateSnapshotSchema,
        },
      ])
    );

    const error = await captureBridgeError(
      api.invoke("video-event", sampleVideoEvent)
    );

    expect(error.failure.code).toBe("invalid-response");
  });

  it("reports a transport failure as a structured transport error", async () => {
    const api = createPreloadApi(
      createStaticRenderer(() => Promise.reject(new Error("ipc exploded"))),
      preloadChannels
    );

    const error = await captureBridgeError(
      api.invoke("video-event", sampleVideoEvent)
    );

    expect(error.failure).toMatchObject({
      code: "transport",
      message: "ipc exploded",
    });
  });

  it("delivers a validated state snapshot to subscribers", () => {
    const { api, mainBridge, pair } = setup();
    const onEvent = vi.fn<(...args: unknown[]) => unknown>();

    const unsubscribe = api.subscribe("state-snapshot", onEvent);

    expect(
      mainBridge.send(pair.webContents, "state-snapshot", sampleSnapshot)
    ).toStrictEqual({
      ok: true,
      value: undefined,
    });

    unsubscribe();

    expect(pair.renderer.listenerCount()).toBe(0);

    mainBridge.send(pair.webContents, "state-snapshot", emptySnapshot);

    expect(onEvent).toHaveBeenCalledExactlyOnceWith(sampleSnapshot);
  });

  it("reports an invalid snapshot payload to onError instead of onEvent", () => {
    const { api, pair } = setup();
    const onEvent = vi.fn<(...args: unknown[]) => unknown>();
    const onError = vi.fn<(...args: unknown[]) => unknown>();

    api.subscribe("state-snapshot", onEvent, onError);

    pair.webContents.send("state-snapshot", {
      ...sampleSnapshot,
      playback: { currentTime: -5, duration: 0, paused: true, volume: 0.5 },
    });

    expect(onEvent).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();

    const failure = onError.mock.calls[0][0] as { code: string };

    expect(failure.code).toBe("invalid-payload");
  });

  it("refuses to subscribe to a renderer->main channel", () => {
    const { api } = setup();

    let caught: unknown;

    try {
      rawSubscribe(api)("video-event", () => {});
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(IpcBridgeError);
    expect((caught as IpcBridgeError).failure.code).toBe("wrong-direction");
  });

  it("refuses to subscribe to an unknown channel", () => {
    const { api } = setup();

    expect(() => rawSubscribe(api)("nope", () => {})).toThrow(IpcBridgeError);
  });

  describe("subscription reporting", () => {
    /**
     * A registry shaped like the production one: one pushed channel to
     * subscribe to, one renderer->main channel the reports land on.
     */
    const reportingChannels = defineChannels([
      {
        channel: "state-snapshot",
        direction: "main->renderer",
        payload: stateSnapshotSchema,
      },
      {
        channel: "subscription-command",
        direction: "renderer->main",
        payload: subscriptionCommandSchema,
      },
    ]);

    /** An api wired to report, over a bridge that records the commands. */
    const setupReporting = () => {
      const commands: unknown[] = [];
      const { pair, renderer } = createSpyRenderer();
      const mainBridge = createMainBridge(pair.main, reportingChannels, {
        "subscription-command": (payload) => {
          commands.push(payload);
        },
      });
      const api = createPreloadApi(renderer, reportingChannels, {
        subscriptionChannel: "subscription-command",
      });

      return { api, commands, mainBridge, pair };
    };

    it("reports every subscribe to the registration channel", () => {
      const { api, commands } = setupReporting();

      const off = api.subscribe("state-snapshot", () => {});

      expect(commands).toStrictEqual([
        { action: "subscribe", channel: "state-snapshot" },
      ]);

      off();

      expect(commands).toStrictEqual([
        { action: "subscribe", channel: "state-snapshot" },
        { action: "unsubscribe", channel: "state-snapshot" },
      ]);
    });

    it("reports nothing when no registration channel is configured", () => {
      const { invokes, pair, renderer } = createSpyRenderer();
      const api = createPreloadApi(renderer, reportingChannels);

      const off = api.subscribe("state-snapshot", () => {});
      off();

      // The subscription itself worked; only the registration is absent.
      expect(invokes).toStrictEqual([]);
      expect(pair.renderer.listenerCount()).toBe(0);
    });

    it("keeps the listener attached when main refuses the report", () => {
      const { pair, renderer } = createSpyRenderer();
      const mainBridge = createMainBridge(pair.main, reportingChannels, {
        // A sender policy refusal: the envelope comes back not-ok.
        "subscription-command": () => {
          throw new Error("refused");
        },
      });
      const api = createPreloadApi(renderer, reportingChannels, {
        subscriptionChannel: "subscription-command",
      });

      let delivered: unknown;
      const off = api.subscribe("state-snapshot", (payload) => {
        delivered = payload;
      });

      // The report failed; the subscription itself must still work.
      pair.webContents.send("state-snapshot", sampleSnapshot);

      expect(delivered).toStrictEqual(sampleSnapshot);

      off();

      expect(pair.renderer.listenerCount()).toBe(0);
      expect(mainBridge).toBeDefined();
    });
  });
});
