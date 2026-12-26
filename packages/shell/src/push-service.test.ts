/**
 * The push service: guards, priming and payload rules, against fake windows.
 *
 * The targeting rules themselves live in `snapshot-targets.test.ts`; the tests
 * here cover what the service adds around them — the destroyed-window skip, the
 * "nothing to send yet" no-op, the refused-payload warn, and the
 * `did-finish-load` re-push. A two-channel toy registry (schemas reused from
 * `@lounge/ipc`) proves the same payload typing the app's real registry gets.
 */
import type { Playback } from "@lounge/ipc";
import {
  createFailure,
  defineChannels,
  playbackSchema,
  videoHookHealthSchema,
} from "@lounge/ipc";
import { describe, expect, it } from "vitest";

import { createPushService } from "./push-service";
import type { SnapshotWindowLike } from "./window-like";

const testChannels = defineChannels([
  {
    channel: "state-snapshot",
    direction: "main->renderer",
    payload: playbackSchema,
  },
  {
    channel: "plugin-state",
    direction: "main->renderer",
    payload: videoHookHealthSchema,
  },
] as const);

type TestRegistry = typeof testChannels;

interface FakeWindow {
  readonly window: SnapshotWindowLike;
  readonly loadListeners: (() => void)[];
  /** Marks the window's renderer gone, the way a crashed page does. */
  readonly destroy: () => void;
  readonly sent: [channel: string, payload: unknown][];
}

const createWindow = (url = "file:///index.html"): FakeWindow => {
  const sent: [string, unknown][] = [];
  const loadListeners: (() => void)[] = [];
  let destroyed = false;
  const window: SnapshotWindowLike = {
    isDestroyed: () => destroyed,
    webContents: {
      getURL: () => url,
      isDestroyed: () => destroyed,
      on: (event, listener) => {
        if (event === "did-finish-load") {
          loadListeners.push(listener);
        }
      },
      send: (channel, payload) => {
        sent.push([channel, payload]);
      },
    },
  };
  return { destroy: () => (destroyed = true), loadListeners, sent, window };
};

interface ServiceHarness {
  readonly refuse: { set: (refuse: boolean) => void };
  readonly sends: { channel: string; payload: unknown }[];
  /** One entry per broadcast the fake bridge validated, mirrors `sendAll`. */
  readonly validations: string[];
  readonly service: ReturnType<typeof createPushService<TestRegistry>>;
  readonly warns: string[];
}

const createHarness = (
  windows: readonly SnapshotWindowLike[]
): ServiceHarness => {
  const sends: { channel: string; payload: unknown }[] = [];
  const validations: string[] = [];
  const warns: string[] = [];
  let refuse = false;
  const service = createPushService<TestRegistry>({
    bridge: () => ({
      send: (sender, channel, payload) => {
        sends.push({ channel, payload });
        // The real bridge delivers after validating; the fake mirrors that.
        sender.send(channel, payload);
        return refuse
          ? {
              error: createFailure("invalid-payload", channel, "no"),
              ok: false,
            }
          : { ok: true, value: undefined };
      },
      sendAll: (targets, channel, payload) => {
        // The real bridge validates a broadcast once, then fans out; the fake
        // mirrors that, one `validations` entry per broadcast.
        validations.push(channel);
        for (const target of targets) {
          sends.push({ channel, payload });
          target.send(channel, payload);
        }
        return refuse
          ? {
              error: createFailure("invalid-payload", channel, "no"),
              ok: false,
            }
          : { ok: true, value: undefined };
      },
    }),
    warn: (channel) => {
      warns.push(channel);
    },
    windows: () => windows,
  });
  return {
    refuse: { set: (value) => (refuse = value) },
    sends,
    validations,
    service,
    warns,
  };
};

describe(createPushService, () => {
  it("pushes the current payload to the windows the rule selects", () => {
    const first = createWindow();
    const second = createWindow();
    const { service } = createHarness([first.window, second.window]);
    service.register("state-snapshot", {
      payload: () => ({
        currentTime: 1,
        duration: 10,
        paused: false,
        volume: 0.5,
      }),
      select: (all) => all.slice(0, 1),
    });

    service.push("state-snapshot");

    expect(first.sent).toStrictEqual([
      [
        "state-snapshot",
        { currentTime: 1, duration: 10, paused: false, volume: 0.5 },
      ],
    ]);
    expect(second.sent).toStrictEqual([]);
  });

  it("skips destroyed windows without sending to them", () => {
    const live = createWindow();
    const gone = createWindow();
    const { service } = createHarness([gone.window, live.window]);
    service.register("state-snapshot", {
      payload: () => ({
        currentTime: 1,
        duration: 10,
        paused: false,
        volume: 0.5,
      }),
      select: (all) => all,
    });

    gone.destroy();
    service.push("state-snapshot");

    expect(live.sent).toStrictEqual([
      [
        "state-snapshot",
        { currentTime: 1, duration: 10, paused: false, volume: 0.5 },
      ],
    ]);
    expect(gone.sent).toStrictEqual([]);
  });

  it("never builds the payload when no window is selected", () => {
    const builds: number[] = [];
    const target = createWindow();
    const { service, validations } = createHarness([target.window]);
    service.register("state-snapshot", {
      payload: () => {
        builds.push(1);
        return {
          currentTime: 1,
          duration: 10,
          paused: false,
          volume: 0.5,
        };
      },
      // Nobody listens: an empty select is the default-config music window.
      select: () => [],
    });

    service.push("state-snapshot");

    expect(builds).toStrictEqual([]);
    expect(validations).toStrictEqual([]);
    expect(target.sent).toStrictEqual([]);
  });

  it("builds and validates one payload per broadcast, not one per window", () => {
    const builds: number[] = [];
    const first = createWindow();
    const second = createWindow();
    const third = createWindow();
    const { service, validations } = createHarness([
      first.window,
      second.window,
      third.window,
    ]);
    service.register("state-snapshot", {
      payload: () => {
        builds.push(1);
        return {
          currentTime: 1,
          duration: 10,
          paused: false,
          volume: 0.5,
        };
      },
      select: (all) => all,
    });

    service.push("state-snapshot");

    // One build, one validation, three deliveries.
    expect(builds).toStrictEqual([1]);
    expect(validations).toStrictEqual(["state-snapshot"]);

    const expected: [string, unknown] = [
      "state-snapshot",
      { currentTime: 1, duration: 10, paused: false, volume: 0.5 },
    ];

    expect(first.sent).toStrictEqual([expected]);
    expect(second.sent).toStrictEqual([expected]);
    expect(third.sent).toStrictEqual([expected]);
  });

  it("pushes nothing while the payload has nothing to send yet", () => {
    const target = createWindow();
    // A state nobody has produced yet: the push is a no-op, like the guard
    // clauses it replaces.
    const wanted: { state?: Playback } = {};
    const service = createPushService<TestRegistry>({
      bridge: () => ({
        send: (sender, channel, payload) => {
          sender.send(channel, payload);
          return { ok: true, value: undefined };
        },
        sendAll: (targets, channel, payload) => {
          for (const receiver of targets) {
            receiver.send(channel, payload);
          }
          return { ok: true, value: undefined };
        },
      }),
      warn: () => null,
      windows: () => [target.window],
    });
    service.register("state-snapshot", {
      payload: () => wanted.state,
      select: (all) => all,
    });

    service.push("state-snapshot");

    expect(target.sent).toStrictEqual([]);

    wanted.state = { currentTime: 1, duration: 10, paused: false, volume: 0.5 };
    service.push("state-snapshot");

    expect(target.sent).toStrictEqual([
      [
        "state-snapshot",
        { currentTime: 1, duration: 10, paused: false, volume: 0.5 },
      ],
    ]);
  });

  it("re-pushes on did-finish-load for a primed channel only", () => {
    const target = createWindow();
    const { service } = createHarness([target.window]);
    service.register("state-snapshot", {
      payload: () => ({
        currentTime: 1,
        duration: 10,
        paused: false,
        volume: 0.5,
      }),
      primeOnLoad: true,
      select: (all) => all,
    });
    service.register("plugin-state", {
      payload: () => ({ hooked: true, lastEventAt: null }),
      // Not primed: a channel's priming set stays exactly what it declares.
      select: (all) => all,
    });

    service.primeWindow(target.window, ["state-snapshot"]);

    expect(target.loadListeners).toHaveLength(1);

    target.loadListeners[0]?.();

    expect(target.sent).toStrictEqual([
      [
        "state-snapshot",
        { currentTime: 1, duration: 10, paused: false, volume: 0.5 },
      ],
    ]);
  });

  it("pushTo targets one window without consulting the select rule", () => {
    const settings = createWindow();
    const other = createWindow();
    const { service } = createHarness([other.window, settings.window]);
    // The tracked-instance select returns nothing: the window is not assigned
    // yet when its own load fires — the exact case pushTo exists for.
    service.register("plugin-state", {
      payload: () => ({ hooked: true, lastEventAt: null }),
      select: () => [],
    });

    service.push("plugin-state");

    expect(settings.sent).toStrictEqual([]);
    expect(other.sent).toStrictEqual([]);

    service.pushTo(settings.window, "plugin-state");

    expect(settings.sent).toStrictEqual([
      ["plugin-state", { hooked: true, lastEventAt: null }],
    ]);
    expect(other.sent).toStrictEqual([]);
  });

  it("warns when a window refuses the payload", () => {
    const target = createWindow();
    const harness = createHarness([target.window]);
    harness.refuse.set(true);
    harness.service.register("state-snapshot", {
      payload: () => ({
        currentTime: 1,
        duration: 10,
        paused: false,
        volume: 0.5,
      }),
      select: (all) => all,
    });

    harness.service.push("state-snapshot");

    expect(harness.warns).toStrictEqual(["state-snapshot"]);
  });
});
