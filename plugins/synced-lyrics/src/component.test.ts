/**
 * Component tests: fake store, fake LRCLIB, no request and no clock.
 *
 * The store double is small on purpose — it keeps snapshots immutable and
 * notifies like the real one, which is all the component's three rules depend
 * on: only timed lyrics are written, a resolver write is answered once, and a
 * replay costs nothing.
 */
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

import type { PluginContext } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import {
  CACHE_CAPACITY,
  createComponent,
  MAX_WRITES_PER_TRACK,
} from "./component";
import type { LyricsFetch, LyricsResponse } from "./provider";

interface TestLine {
  readonly startTimeMs: number;
  readonly text: string;
}

type TestLyrics =
  | { readonly kind: "timed"; readonly lines: readonly TestLine[] }
  | { readonly kind: "static"; readonly text: string }
  | null;

interface TestTrack {
  readonly author: string;
  readonly lengthSeconds: number;
  readonly title: string;
  readonly videoId: string;
}

interface TestState {
  readonly lyrics: TestLyrics;
  readonly playback: { readonly duration: number };
  readonly track: TestTrack | null;
}

interface FakeStore {
  /**
   * A lyric write by whoever is not this component (the resolver), recorded
   * separately so an assertion counts the component's writes only.
   */
  readonly fromResolver: (lyrics: TestLyrics) => void;
  readonly get: () => TestState;
  readonly lyricsWrites: () => readonly TestLyrics[];
  readonly subscribe: (listener: (state: TestState) => void) => () => void;
  readonly update: (patch: Partial<TestState>) => void;
}

/** The real store's behaviour, minus everything the component never touches. */
const createFakeStore = (initial: TestState): FakeStore => {
  let state = initial;
  const listeners = new Set<(state: TestState) => void>();
  const writes: TestLyrics[] = [];

  const notify = (): void => {
    for (const listener of new Set(listeners)) {
      listener(state);
    }
  };

  return {
    fromResolver: (lyrics) => {
      state = { ...state, lyrics };
      notify();
    },
    get: () => state,
    lyricsWrites: () => writes,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update: (patch) => {
      const changed = Object.keys(patch).some(
        (key) =>
          !Object.is(
            patch[key as keyof TestState],
            state[key as keyof TestState]
          )
      );
      if (!changed) {
        return;
      }
      if (patch.lyrics !== undefined) {
        writes.push(patch.lyrics);
      }
      state = { ...state, ...patch };
      notify();
    },
  };
};

const track = (videoId: string, author = "Rick Astley"): TestTrack => ({
  author,
  lengthSeconds: 214,
  title: "Never Gonna Give You Up",
  videoId,
});

/** A `/api/get` answer carrying one timed line. */
const timedRecord = (lrc = "[00:18.83]We're no strangers to love") => ({
  duration: 214,
  plainLyrics: null,
  syncedLyrics: lrc,
});

const answer = (body: unknown, status = 200): LyricsResponse => ({
  json: () => Promise.resolve(body),
  ok: status >= 200 && status < 300,
  status,
});

/** The default provider: LRCLIB has timed lyrics for whatever is asked. */
const timedAnswer: LyricsFetch = () =>
  Promise.resolve(answer(timedRecord(), 200));

/** LRCLIB with nothing to say: 404 on the exact lookup, empty searches. */
const emptyLrclib: LyricsFetch = (url) =>
  Promise.resolve(
    new URL(url).pathname === "/api/get" ? answer(null, 404) : answer([])
  );

interface Harness {
  readonly calls: readonly string[];
  readonly ctx: PluginContext;
  readonly logs: readonly string[];
  readonly store: FakeStore;
  readonly dispose: () => void;
  /** Fires the config-change listeners the component subscribed to. */
  readonly changeConfig: () => void;
}

const createHarness = (
  options: { fetch?: LyricsFetch; initial?: Partial<TestState> } = {}
): Harness => {
  const store = createFakeStore({
    lyrics: null,
    playback: { duration: 0 },
    track: track("one"),
    ...options.initial,
  });
  const calls: string[] = [];
  const logs: string[] = [];
  const respond = options.fetch ?? timedAnswer;
  const fetch: LyricsFetch = (url, init) => {
    calls.push(url);
    return respond(url, init);
  };

  // The component reads the plugin's config (its provider) and follows a
  // change of it, so the double carries the two members the real context has:
  // `get` answers an empty config (schema defaults) and `onConfigChange`
  // records its subscribers for a test to notify.
  const configListeners: (() => void)[] = [];
  const ctx = {
    get: () => null,
    onConfigChange: (listener: () => void) => {
      configListeners.push(listener);
      return () => {
        const index = configListeners.indexOf(listener);
        if (index !== -1) {
          configListeners.splice(index, 1);
        }
      };
    },
    stateStore: store,
  };
  const component = createComponent({
    fetch,
    log: (message) => {
      logs.push(message);
    },
  });
  // SAFETY: the component reads exactly `ctx.stateStore` (get / subscribe /
  // update) and nothing else from its context, which is all the double above
  // implements — with the real store's immutability and notification order.
  // Its return type is `PluginDisposer | undefined | void`; this component
  // always returns its disposer.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above; the second hop narrows the component's `void`-capable return, which this component never takes.
  const dispose = component(ctx as unknown as PluginContext) as () => void;

  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above.
  return {
    calls,
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: same double as the component call above; the fake context is the truth.
    ctx: ctx as unknown as PluginContext,
    changeConfig: () => {
      for (const listener of configListeners) {
        listener();
      }
    },
    dispose,
    logs,
    store,
  };
};

/** Lets the component's fire-and-forget lookup settle. */
const settle = (): Promise<void> => delay(0);

describe("synced-lyrics component", () => {
  it("writes LRCLIB's timed lines for the track that started", async () => {
    const harness = createHarness({
      initial: { track: track("one", "Rick Astley - Topic") },
    });

    await settle();

    expect(harness.store.get().lyrics).toEqual({
      kind: "timed",
      lines: [{ startTimeMs: 18_830, text: "We're no strangers to love" }],
    });
    const asked = new URL(harness.calls[0] ?? "");
    expect(asked.searchParams.get("artist_name")).toBe("Rick Astley");
    expect(asked.searchParams.get("track_name")).toBe(
      "Never Gonna Give You Up"
    );
    expect(asked.searchParams.get("duration")).toBe("214");
  });

  it("never downgrades: static lyrics stay when LRCLIB has no timed ones", async () => {
    const harness = createHarness({
      fetch: emptyLrclib,
      initial: { lyrics: { kind: "static", text: "the shelf" } },
    });

    await settle();

    expect(harness.store.get().lyrics).toEqual({
      kind: "static",
      text: "the shelf",
    });
    expect(harness.store.lyricsWrites()).toHaveLength(0);
    expect(harness.logs).toEqual([]);
  });

  it("does not replace timed lyrics the resolver already wrote", async () => {
    const resolverLyrics: TestLyrics = {
      kind: "timed",
      lines: [{ startTimeMs: 500, text: "a real transcript cue" }],
    };
    const harness = createHarness({ initial: { lyrics: resolverLyrics } });

    await settle();

    expect(harness.store.get().lyrics).toBe(resolverLyrics);
    expect(harness.store.lyricsWrites()).toHaveLength(0);
  });

  it("re-asserts its timed set when the resolver writes static for the same track", async () => {
    const harness = createHarness();
    await settle();
    expect(harness.store.lyricsWrites()).toHaveLength(1);

    harness.store.fromResolver({ kind: "static", text: "late shelf" });

    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
    expect(harness.store.lyricsWrites()).toHaveLength(2);
  });

  it("stops re-asserting after the per-track budget", async () => {
    const harness = createHarness();
    await settle();

    const writes = MAX_WRITES_PER_TRACK + 2;
    const staticWrites = Array.from({ length: writes }, (_, index) => ({
      kind: "static" as const,
      text: `shelf ${index}`,
    }));
    for (const lyrics of staticWrites) {
      harness.store.fromResolver(lyrics);
    }

    expect(harness.store.lyricsWrites()).toHaveLength(MAX_WRITES_PER_TRACK);
    expect(harness.store.get().lyrics).toMatchObject({ kind: "static" });
  });

  it("answers a replay from memory instead of refetching", async () => {
    const harness = createHarness();
    await settle();
    expect(harness.calls).toHaveLength(1);

    harness.store.update({ track: null });
    harness.store.update({ track: track("one") });
    await settle();

    expect(harness.calls).toHaveLength(1);
    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
  });

  it("keeps a track whose lookup failed uncached, logging it once", async () => {
    const harness = createHarness({
      fetch: () => Promise.reject(new Error("socket hang up")),
    });
    await settle();

    expect(harness.logs).toHaveLength(1);
    expect(harness.logs[0]).toContain("socket hang up");
    expect(harness.store.lyricsWrites()).toHaveLength(0);

    harness.store.update({ track: null });
    harness.store.update({ track: track("one") });
    await settle();

    expect(harness.calls.length).toBeGreaterThan(1);
    expect(harness.logs).toHaveLength(1);
  });

  it("drops an answer that arrives after the track changed", async () => {
    // A one-shot gate: the first lookup stays open until the test opens it, so
    // the track can change while that request is still in flight.
    const gate = new EventTarget();
    let asked = 0;
    const harness = createHarness({
      fetch: async (_url) => {
        asked += 1;
        if (asked === 1) {
          await once(gate, "release");
          return answer(timedRecord("[00:01.00]one's line"));
        }
        return answer(null, 404);
      },
    });

    harness.store.update({ track: track("two") });
    gate.dispatchEvent(new Event("release"));
    await settle();

    // "one"'s answer belongs to a track that is gone, and "two" had none.
    expect(harness.store.get().track?.videoId).toBe("two");
    expect(harness.store.lyricsWrites()).toHaveLength(0);
  });

  it("bounds the cache", async () => {
    const harness = createHarness();
    await settle();

    const evictions = CACHE_CAPACITY + 5;
    for (let index = 0; index < evictions; index += 1) {
      harness.store.update({ track: track(`video-${index}`) });
    }
    await settle();

    // The oldest entry was evicted, so replaying it costs one more lookup.
    const before = harness.calls.length;
    harness.store.update({ track: track("video-0") });
    await settle();
    expect(harness.calls.length).toBe(before + 1);
  });

  it("stops writing once disposed", async () => {
    const harness = createHarness();
    await settle();
    harness.dispose();

    harness.store.fromResolver({ kind: "static", text: "after teardown" });

    expect(harness.store.get().lyrics).toMatchObject({ kind: "static" });
  });
});
