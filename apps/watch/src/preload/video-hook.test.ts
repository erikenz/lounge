/**
 * Boundary tests for the video hook.
 *
 * `video-hook.ts` is the app's only DOM-touching module, and its call site (the
 * preload bootstrap) is untestable. The seams it takes as options — `document`,
 * `emitEvent`, `emitHealth`, `now`, `warn` and the two command subscriptions —
 * are therefore the only test door, and this file drives the hook through them
 * with a hand-built fake document. No jsdom: the hook reads two members of
 * `document` (`location.href`, `querySelector("video")`) and the standard media
 * events of the element it finds, which is the whole surface faked below.
 */

import type {
  PlaybackCommand,
  TransportCommand,
  VideoEvent,
  VideoHealth,
} from "@lounge/ipc";
import type { MediaSessionActionName } from "@lounge/shell/media-session-actions";
import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { VideoHook, VideoHookOptions } from "./video-hook";
import { startVideoHook } from "./video-hook";

/** Mirrors the module's private poll interval: one SPA re-poll every 500 ms. */
const POLL_MS = 500;

/**
 * Stand-in disposer for the subscription seams.
 *
 * These tests subscribe only to capture the handler the hook registers, so the
 * teardown is a no-op that still has the `() => void` shape the seam requires.
 */
const noDisposer: () => void = vi.fn<() => void>();

/** The six standard media events the hook binds to the element it hooks. */
const BOUND_EVENTS = 6;

/**
 * Resolves the way `HTMLMediaElement.play()`, `pause()` and
 * `requestPictureInPicture()` do: a promise, never a value the hook reports.
 */
const settle = async (): Promise<void> => {
  await Promise.resolve();
};

interface FakeVideoState {
  currentTime: number;
  duration: number;
  isConnected: boolean;
  paused: boolean;
  playbackRate: number;
  volume: number;
}

interface FakeVideo {
  /** The handle the fake document hands back from `querySelector("video")`. */
  readonly element: HTMLVideoElement;
  readonly listenerCount: () => number;
  readonly pause: Mock<() => Promise<void>>;
  readonly play: Mock<() => Promise<void>>;
  readonly requestPictureInPicture: Mock<() => Promise<void>>;
  /** Mutable media state: tests change it between dispatches. */
  readonly state: FakeVideoState;
  /** Fires every listener registered for `type`, honouring `{ once: true }`. */
  readonly dispatch: (type: string) => void;
}

interface Registration {
  readonly handler: EventListener;
  readonly once: boolean;
}

/**
 * A `<video>` stand-in with real listener bookkeeping.
 *
 * The bookkeeping is the point: the hook's cleanup paths (element replaced,
 * navigation, `stop`) are only observable through which listeners are left
 * behind.
 */
const createVideo = (initial: Partial<FakeVideoState> = {}): FakeVideo => {
  const state: FakeVideoState = {
    currentTime: 0,
    duration: Number.NaN,
    isConnected: true,
    paused: true,
    playbackRate: 1,
    volume: 1,
    ...initial,
  };

  const registrations = new Map<string, Registration[]>();
  const listOf = (type: string): Registration[] =>
    registrations.get(type) ?? [];

  const addEventListener = (
    type: string,
    handler: EventListener,
    options?: AddEventListenerOptions | boolean
  ): void => {
    const once =
      typeof options === "object" && options !== null && options.once === true;
    registrations.set(type, [...listOf(type), { handler, once }]);
  };

  const removeEventListener = (type: string, handler: EventListener): void => {
    registrations.set(
      type,
      listOf(type).filter((entry) => entry.handler !== handler)
    );
  };

  const dispatch = (type: string): void => {
    // Safe without a snapshot: adding or removing a listener replaces the array
    // in the map instead of mutating the one being iterated.
    for (const entry of listOf(type)) {
      if (entry.once) {
        removeEventListener(type, entry.handler);
      }
      entry.handler(new Event(type));
    }
  };

  const play = vi.fn<() => Promise<void>>(settle);
  const pause = vi.fn<() => Promise<void>>(settle);
  const requestPictureInPicture = vi.fn<() => Promise<void>>(settle);

  const element = {
    addEventListener,
    get currentTime() {
      return state.currentTime;
    },
    set currentTime(value: number) {
      state.currentTime = value;
    },
    get duration() {
      return state.duration;
    },
    get isConnected() {
      return state.isConnected;
    },
    pause,
    get paused() {
      return state.paused;
    },
    get playbackRate() {
      return state.playbackRate;
    },
    set playbackRate(value: number) {
      state.playbackRate = value;
    },
    play,
    removeEventListener,
    requestPictureInPicture,
    get volume() {
      return state.volume;
    },
    set volume(value: number) {
      state.volume = value;
    },
  };

  return {
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the hook reaches only the standard media properties, the two listener methods and `isConnected` on this fake; nothing else of `HTMLVideoElement` can be observed.
    element: element as unknown as HTMLVideoElement,
    listenerCount: () => {
      let total = 0;
      for (const list of registrations.values()) {
        total += list.length;
      }
      return total;
    },
    pause,
    play,
    requestPictureInPicture,
    state,
    dispatch,
  };
};

interface FakeDocument {
  /** Set to make the next `querySelector("video")` throw, like a broken page. */
  broken: boolean;
  href: string;
  video: HTMLVideoElement | null;
}

/** The hook's `document` seam, built over the mutable fake above. */
const documentSeam = (fake: FakeDocument): Document =>
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the hook reads only `location.href` and `querySelector("video")`; any other member of this `Document` would be `undefined`, which the hook never touches.
  ({
    get location() {
      return { href: fake.href };
    },
    querySelector: () => {
      if (fake.broken) {
        throw new Error("document is not queryable");
      }
      return fake.video;
    },
  }) as unknown as Document;

interface Harness {
  /** The clock the hook reads for its timeupdate throttle. */
  readonly clock: { at: number };
  readonly document: FakeDocument;
  readonly events: VideoEvent[];
  readonly healths: VideoHealth[];
  readonly hook: VideoHook;
  /** Advances the poll timer by `ticks` intervals. */
  readonly tick: (ticks?: number) => void;
  readonly warns: string[];
}

const createHarness = (
  video: FakeVideo | null = createVideo(),
  overrides: Partial<VideoHookOptions> = {}
): Harness => {
  const fakeDocument: FakeDocument = {
    broken: false,
    href: "https://music.youtube.com/watch?v=abc123",
    video: video?.element ?? null,
  };
  const events: VideoEvent[] = [];
  const healths: VideoHealth[] = [];
  const warns: string[] = [];
  const clock = { at: 0 };

  const hook = startVideoHook({
    document: documentSeam(fakeDocument),
    emitEvent: (event) => {
      events.push(event);
    },
    emitHealth: (health) => {
      healths.push(health);
    },
    now: () => clock.at,
    warn: (message) => {
      warns.push(message);
    },
    ...overrides,
  });

  return {
    clock,
    document: fakeDocument,
    events,
    healths,
    hook,
    tick: (ticks = 1) => {
      vi.advanceTimersByTime(POLL_MS * ticks);
    },
    warns,
  };
};

describe("video hook", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  describe("startVideoHook attach and health", () => {
    it("hooks an element it finds on the very first poll", () => {
      const video = createVideo();
      const harness = createHarness(video);

      // Reported synchronously at start, before any timer tick.
      expect(harness.healths).toStrictEqual([{ hooked: true }]);
      expect(video.listenerCount()).toBe(BOUND_EVENTS);
    });

    it("reports an already-playing element on attach", () => {
      const video = createVideo({ currentTime: 12, paused: false });
      const harness = createHarness(video);

      expect(harness.events).toStrictEqual([{ currentTime: 12, type: "play" }]);
    });

    it("treats an already-playing element at the start as a fresh start", () => {
      const video = createVideo({ currentTime: 0.4, paused: false });
      const harness = createHarness(video);

      expect(harness.events).toStrictEqual([
        { currentTime: 0.4, type: "play" },
        { type: "freshStart" },
      ]);
    });

    it("does not emit initial playback events for a paused element", () => {
      const video = createVideo({ currentTime: 12 });
      const harness = createHarness(video);

      expect(harness.events).toStrictEqual([]);
    });

    it("reports the element going away exactly once", () => {
      const video = createVideo();
      const harness = createHarness(video);

      harness.document.video = null;
      harness.tick();

      expect(harness.healths).toStrictEqual([
        { hooked: true },
        { hooked: false, reason: "video element removed" },
      ]);
      expect(video.listenerCount()).toBe(0);

      harness.tick(5);

      expect(harness.healths).toHaveLength(2);
    });

    it("reports a missing element once, after ten empty polls", () => {
      const harness = createHarness(null);

      // The first poll is miss #1: an SPA that is still booting stays silent.
      expect(harness.healths).toStrictEqual([]);

      harness.tick(8);

      expect(harness.healths).toStrictEqual([]);

      harness.tick();

      expect(harness.healths).toStrictEqual([
        { hooked: false, reason: "video element not found" },
      ]);

      harness.tick(5);

      expect(harness.healths).toHaveLength(1);
    });

    it("reports a changed unhooked reason instead of deduping on the boolean", () => {
      const video = createVideo();
      const harness = createHarness(video);

      harness.document.video = null;
      // One tick detaches ("removed"); ten more empty polls reach the failure
      // threshold, whose reason differs and must be delivered so main never
      // displays a stale reason.
      harness.tick(11);

      expect(harness.healths).toStrictEqual([
        { hooked: true },
        { hooked: false, reason: "video element removed" },
        { hooked: false, reason: "video element not found" },
      ]);
    });

    it("re-hooks when the page swaps in a new element", () => {
      const first = createVideo();
      const harness = createHarness(first);
      const second = createVideo();

      harness.document.video = second.element;
      harness.tick();

      expect(harness.healths).toStrictEqual([
        { hooked: true },
        { hooked: false, reason: "video element replaced" },
        { hooked: true },
      ]);
      expect(first.listenerCount()).toBe(0);
      expect(second.listenerCount()).toBe(BOUND_EVENTS);
    });

    it("re-hooks an element that reports itself as disconnected", () => {
      const video = createVideo();
      const harness = createHarness(video);

      video.state.isConnected = false;
      harness.tick();

      expect(harness.healths).toStrictEqual([
        { hooked: true },
        { hooked: false, reason: "video element replaced" },
        { hooked: true },
      ]);
    });

    it("detaches and re-attaches across a SPA navigation", () => {
      const video = createVideo();
      const harness = createHarness(video);

      harness.document.href = "https://music.youtube.com/watch?v=def456";
      harness.tick();

      expect(harness.healths).toStrictEqual([
        { hooked: true },
        { hooked: false, reason: "navigation" },
        { hooked: true },
      ]);
      expect(video.listenerCount()).toBe(BOUND_EVENTS);
    });

    it("reports a hook error instead of throwing when the document raises", () => {
      const video = createVideo();
      const harness = createHarness(video);

      harness.document.broken = true;

      expect(() => {
        harness.tick();
      }).not.toThrow();
      expect(harness.healths).toStrictEqual([
        { hooked: true },
        { hooked: false, reason: "hook error" },
      ]);
    });
  });

  describe("startVideoHook event mapping", () => {
    it("arms a one-shot duration probe when a fresh start reports NaN", () => {
      const video = createVideo();
      const harness = createHarness(video);

      video.dispatch("play");

      expect(harness.events).toStrictEqual([
        { currentTime: 0, type: "play" },
        { type: "freshStart" },
      ]);
      expect(video.listenerCount()).toBe(BOUND_EVENTS + 1);

      // Metadata arrives later: the probe settles on the first durationchange.
      video.state.duration = 231.4;
      video.dispatch("durationchange");

      expect(harness.events.slice(2)).toStrictEqual([
        { duration: 231.4, type: "loadedmetadata" },
      ]);
      expect(video.listenerCount()).toBe(BOUND_EVENTS);

      video.dispatch("durationchange");

      expect(harness.events).toHaveLength(3);
    });

    it("reports duration immediately when the element already has it", () => {
      const video = createVideo({ duration: 210 });
      const harness = createHarness(video);

      video.dispatch("play");

      expect(harness.events).toStrictEqual([
        { currentTime: 0, type: "play" },
        { type: "freshStart" },
        { duration: 210, type: "loadedmetadata" },
      ]);
      // Settled synchronously: no probe listener is left behind.
      expect(video.listenerCount()).toBe(BOUND_EVENTS);
    });

    it.each([
      { at: 0.999, freshStart: true },
      { at: 1, freshStart: false },
    ])(
      "treats a play at $at seconds as a fresh start: $freshStart",
      ({ at, freshStart }) => {
        const video = createVideo({ currentTime: at });
        const harness = createHarness(video);

        video.dispatch("play");

        expect(harness.events.map((event) => event.type)).toStrictEqual(
          freshStart ? ["play", "freshStart"] : ["play"]
        );
        expect(video.listenerCount()).toBe(
          freshStart ? BOUND_EVENTS + 1 : BOUND_EVENTS
        );
      }
    );

    it("treats an unusable position at play as the start", () => {
      const video = createVideo({ currentTime: Number.NaN });
      const harness = createHarness(video);

      video.dispatch("play");

      expect(harness.events).toStrictEqual([
        { currentTime: 0, type: "play" },
        { type: "freshStart" },
      ]);
    });

    it("throttles timeupdate to one report per second of the injected clock", () => {
      const video = createVideo({ currentTime: 5, duration: 100 });
      const harness = createHarness(video);

      harness.clock.at = 1000;
      video.dispatch("timeupdate");
      harness.clock.at = 1500;
      video.dispatch("timeupdate");
      // Exactly one reporting interval later: the boundary is inclusive.
      harness.clock.at = 2000;
      video.dispatch("timeupdate");

      expect(harness.events).toStrictEqual([
        { currentTime: 5, duration: 100, type: "timeupdate" },
        { currentTime: 5, duration: 100, type: "timeupdate" },
      ]);
    });

    it("resets the timeupdate throttle window when a new element is attached", () => {
      const first = createVideo({ currentTime: 5, duration: 100 });
      const harness = createHarness(first);
      const second = createVideo({ currentTime: 9, duration: 100 });

      harness.clock.at = 1000;
      first.dispatch("timeupdate");
      // Element swap mid-window: the new element's first timeupdate must not be
      // swallowed by the old element's throttle window.
      harness.document.video = second.element;
      harness.clock.at = 1300;
      harness.tick();
      second.dispatch("timeupdate");

      expect(harness.events).toStrictEqual([
        { currentTime: 5, duration: 100, type: "timeupdate" },
        { currentTime: 9, duration: 100, type: "timeupdate" },
      ]);
    });

    it("drops a timeupdate with no position but keeps the throttle window", () => {
      const video = createVideo({ currentTime: Number.NaN, duration: 100 });
      const harness = createHarness(video);

      harness.clock.at = 1000;
      video.dispatch("timeupdate");

      expect(harness.events).toStrictEqual([]);

      video.state.currentTime = 7;
      harness.clock.at = 1500;
      // Still inside the window the dropped event already consumed.
      video.dispatch("timeupdate");
      harness.clock.at = 2000;
      video.dispatch("timeupdate");

      expect(harness.events).toStrictEqual([
        { currentTime: 7, duration: 100, type: "timeupdate" },
      ]);
    });

    it("omits duration from a timeupdate when the element reports NaN", () => {
      const video = createVideo({ currentTime: 5, duration: Number.NaN });
      const harness = createHarness(video);

      harness.clock.at = 1000;
      video.dispatch("timeupdate");

      expect(harness.events).toStrictEqual([
        { currentTime: 5, type: "timeupdate" },
      ]);
    });

    it("reports pause with an unusable position as zero", () => {
      const video = createVideo({ currentTime: Number.NaN });
      const harness = createHarness(video);

      video.dispatch("pause");

      expect(harness.events).toStrictEqual([{ currentTime: 0, type: "pause" }]);
    });

    it("drops a seek report with no usable position", () => {
      const video = createVideo({ currentTime: Number.NaN });
      const harness = createHarness(video);

      video.dispatch("seeked");

      expect(harness.events).toStrictEqual([]);

      video.state.currentTime = 42;
      video.dispatch("seeked");

      expect(harness.events).toStrictEqual([
        { currentTime: 42, type: "seeked" },
      ]);
    });

    it("omits a volume the element cannot report", () => {
      const video = createVideo({ volume: Number.NaN });
      const harness = createHarness(video);

      video.dispatch("volumechange");

      expect(harness.events).toStrictEqual([{ type: "volumechange" }]);
    });

    it("omits a volume outside the element's own range", () => {
      const video = createVideo({ volume: 1.5 });
      const harness = createHarness(video);

      video.dispatch("volumechange");
      video.state.volume = 0.4;
      video.dispatch("volumechange");

      expect(harness.events).toStrictEqual([
        { type: "volumechange" },
        { type: "volumechange", volume: 0.4 },
      ]);
    });

    it("omits duration from loadedmetadata when the element has none", () => {
      const video = createVideo({ duration: Number.NaN });
      const harness = createHarness(video);

      video.dispatch("loadedmetadata");

      expect(harness.events).toStrictEqual([{ type: "loadedmetadata" }]);
    });

    it("never throws when the bridge rejects its own payloads", () => {
      const video = createVideo();
      let eventCalls = 0;
      const harness = createHarness(video, {
        emitEvent: () => {
          eventCalls += 1;
          throw new Error("bridge is gone");
        },
        emitHealth: () => {
          throw new Error("bridge is gone");
        },
      });

      expect(() => {
        video.dispatch("play");
        video.dispatch("volumechange");
      }).not.toThrow();
      expect(eventCalls).toBeGreaterThan(0);
      expect(harness.healths).toStrictEqual([]);
    });
  });

  describe("startVideoHook stop", () => {
    it("detaches, unsubscribes and stops polling", () => {
      const video = createVideo();
      const unsubscribeCommands: () => void = vi.fn<() => void>();
      const unsubscribeTransport: () => void = vi.fn<() => void>();
      const harness = createHarness(video, {
        subscribeCommands: () => unsubscribeCommands,
        subscribeTransport: () => unsubscribeTransport,
      });

      harness.hook.stop();

      expect(harness.healths).toStrictEqual([
        { hooked: true },
        { hooked: false, reason: "stopped" },
      ]);
      expect(video.listenerCount()).toBe(0);
      expect(unsubscribeCommands).toHaveBeenCalledOnce();
      expect(unsubscribeTransport).toHaveBeenCalledOnce();

      harness.tick(3);
      video.dispatch("play");

      expect(harness.events).toStrictEqual([]);
    });

    it("is safe to call more than once", () => {
      const harness = createHarness(createVideo());
      harness.hook.stop();
      const reported = harness.healths.length;

      expect(() => {
        harness.hook.stop();
      }).not.toThrow();
      expect(harness.healths).toHaveLength(reported);
    });
  });

  describe("startVideoHook command seams", () => {
    it("applies playback commands to whatever element is hooked", () => {
      const video = createVideo({ duration: 100 });
      let handler: ((command: PlaybackCommand) => void) | undefined;
      const harness = createHarness(video, {
        subscribeCommands: (next) => {
          handler = next;
          return noDisposer;
        },
      });

      const send = (command: PlaybackCommand): void => {
        handler?.(command);
      };

      send({ type: "volume", value: 0.4 });
      send({ seconds: 30, type: "seek" });
      send({ rate: 2, type: "speed" });

      expect(video.state.volume).toBe(0.4);
      expect(video.state.currentTime).toBe(30);
      expect(video.state.playbackRate).toBe(2);
      expect(harness.warns).toStrictEqual([]);
    });

    it("warns and drops a command while no element is hooked", () => {
      const video = createVideo();
      let handler: ((command: PlaybackCommand) => void) | undefined;
      const harness = createHarness(video, {
        subscribeCommands: (next) => {
          handler = next;
          return noDisposer;
        },
      });

      harness.document.video = null;
      harness.tick();
      handler?.({ type: "volume", value: 0.2 });

      // The subscription outlives the element, so the command must be dropped
      // rather than applied to a video that is no longer on the page.
      expect(video.state.volume).toBe(1);
      expect(harness.warns).toStrictEqual([
        'no video element hooked; dropped "volume" command',
      ]);
    });

    it("keeps running when a bridge refuses to subscribe", () => {
      const harness = createHarness(createVideo(), {
        subscribeCommands: () => {
          throw new Error("no command bridge");
        },
        subscribeTransport: () => {
          throw new Error("no transport bridge");
        },
      });

      expect(harness.healths).toStrictEqual([{ hooked: true }]);
      expect(() => {
        harness.hook.stop();
      }).not.toThrow();
    });

    it("asks the page's media session before touching the element", () => {
      const video = createVideo();
      const requested: MediaSessionActionName[] = [];
      let handler: ((command: TransportCommand) => void) | undefined;
      const harness = createHarness(video, {
        requestTransport: (action) => {
          requested.push(action);
          return true;
        },
        subscribeTransport: (next) => {
          handler = next;
          return noDisposer;
        },
      });

      handler?.({ action: "next" });
      handler?.({ action: "previous" });

      expect(requested).toStrictEqual(["nexttrack", "previoustrack"]);
      expect(video.play).not.toHaveBeenCalled();
      expect(harness.warns).toStrictEqual([]);
    });

    it("warns when the page has no handler for a transport action", () => {
      const video = createVideo();
      let handler: ((command: TransportCommand) => void) | undefined;
      const harness = createHarness(video, {
        requestTransport: () => false,
        subscribeTransport: (next) => {
          handler = next;
          return noDisposer;
        },
      });

      handler?.({ action: "next" });

      expect(harness.warns).toStrictEqual([
        'transport "next" unavailable: the page registered no media-session handler',
      ]);
      expect(video.play).not.toHaveBeenCalled();
    });

    it("falls back to the element for play and pause", () => {
      const video = createVideo();
      let handler: ((command: TransportCommand) => void) | undefined;
      const harness = createHarness(video, {
        subscribeTransport: (next) => {
          handler = next;
          return noDisposer;
        },
      });

      handler?.({ action: "play" });
      handler?.({ action: "pause" });

      expect(video.play).toHaveBeenCalledOnce();
      expect(video.pause).toHaveBeenCalledOnce();
      expect(harness.warns).toStrictEqual([]);
    });

    it("warns instead of throwing when no element serves play", () => {
      let handler: ((command: TransportCommand) => void) | undefined;
      const harness = createHarness(null, {
        subscribeTransport: (next) => {
          handler = next;
          return noDisposer;
        },
      });

      expect(() => {
        handler?.({ action: "play" });
      }).not.toThrow();
      expect(harness.warns).toStrictEqual([
        'no video element hooked; dropped "play" transport command',
      ]);
    });
  });
});
