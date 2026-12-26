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
  isRetrying,
  MAX_WRITES_PER_TRACK,
  setSourceOf,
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

/**
 * Routes InnerTube fakes: /next and /browse to their answers, anything else
 * (the fallback chain's hosts) to LRCLIB's timed record.
 *
 * @param next - the /next response body
 * @param browse - the /browse response body; null answers a 404
 * @returns the fake fetch
 */
const youtubeFetcher =
  (next: unknown, browse: unknown): LyricsFetch =>
  (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/next")) {
      return Promise.resolve(answer(next, 200));
    }
    if (path.endsWith("/browse")) {
      return Promise.resolve(answer(browse, 200));
    }
    return timedAnswer();
  };

/** The default provider: LRCLIB has timed lyrics for whatever is asked. */
const timedAnswer = (): Promise<LyricsResponse> =>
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
  /** Fires the config listeners; a provider value updates the config first. */
  readonly changeConfig: (nextProvider?: string) => void;
}

const createHarness = (
  options: {
    fetch?: LyricsFetch;
    initial?: Partial<TestState>;
    maxLookupRetries?: number;
    retryDelayMs?: number;
    /** The stored provider config the component reads. */
    provider?: string;
    /** The stored fallback switch the component reads. */
    fallback?: boolean;
  } = {}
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
  // The stored config the double serves: the change-notification test
  // rewrites these, so they stay mutable.
  let storedProvider = options.provider;
  const storedFallback = options.fallback;
  const readStored = (path: string): unknown => {
    if (path === "provider") {
      return storedProvider;
    }
    if (path === "fallback") {
      return storedFallback;
    }
    return null;
  };
  const ctx = {
    get: (path: string) => readStored(path),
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
    maxLookupRetries: options.maxLookupRetries,
    retryDelayMs: options.retryDelayMs,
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
    changeConfig: (nextProvider?: string) => {
      if (nextProvider !== undefined) {
        storedProvider = nextProvider;
      }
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

  it("queries with the page's length, not the media element's duration", async () => {
    // The element's duration is whatever stream the player last loaded: a
    // Song/Video toggle or a preloaded next track left 813 s in the store for
    // a 250 s track, and LRCLIB's search tolerance then rejected every
    // record — which read as "no lyrics" for the whole song.
    const harness = createHarness({
      initial: {
        playback: { duration: 813 },
        track: track("one", "Ricchi E Poveri"),
      },
    });

    await settle();

    const asked = new URL(harness.calls[0] ?? "");
    expect(asked.searchParams.get("duration")).toBe("214");
  });

  it("prefers the media duration only when the page published none", async () => {
    const harness = createHarness({
      initial: {
        playback: { duration: 813 },
        track: { ...track("one", "Ricchi E Poveri"), lengthSeconds: 0 },
      },
    });

    await settle();

    const asked = new URL(harness.calls[0] ?? "");
    expect(asked.searchParams.get("duration")).toBe("813");
  });

  /** The `/next` answer of a track WITH a lyrics tab: the MPLYt_ browseId. */
  const NEXT_WITH_LYRICS = {
    contents: {
      singleColumnBrowseResultRenderer: {
        tabs: [
          {
            tabRenderer: {
              title: "Lyrics",
              endpoint: {
                browseEndpoint: { browseId: "MPLYt_test-8" },
              },
            },
          },
        ],
      },
    },
  };

  /** The `/next` answer of a track with no lyrics tab. */
  const NEXT_WITHOUT_LYRICS = { contents: {} };

  /** The `/browse` answer of the mobile client: synced cue times. */
  const TIMED_BROWSE = {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            musicLyricsSectionRenderer: {
              contents: [
                {
                  lyricsData: {
                    timedLyricsData: [
                      {
                        lyricLine: "♪",
                        cueRange: { startTimeMilliseconds: "0" },
                      },
                      {
                        lyricLine: "first line",
                        cueRange: { startTimeMilliseconds: "18810" },
                      },
                      {
                        lyricLine: "second line",
                        cueRange: { startTimeMilliseconds: "24170" },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    },
  };

  /** The `/browse` answer: a Musixmatch shelf carrying the lyric text. */
  const LYRICS_SHELF = {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            musicDescriptionShelfRenderer: {
              description: {
                runs: [{ text: "YouTube's own lyric text\nsecond line" }],
              },
              footer: { runs: [{ text: "Source: Musixmatch" }] },
            },
          },
        ],
      },
    },
  };

  it("fetches YouTube's own record when the default provider is YouTube Music", async () => {
    // The provider is respected at the source: the plugin asks YouTube
    // itself (the same /next + /browse the lyrics tab makes — the wire only
    // delivers that shelf unreliably), and the chain is not asked at all.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITH_LYRICS, LYRICS_SHELF),
      provider: "youtube",
      fallback: false,
    });
    await settle();

    expect(harness.store.get().lyrics).toEqual({
      kind: "static",
      text: "YouTube's own lyric text\nsecond line",
    });
    const paths = harness.calls.map((url) => new URL(url).pathname);
    expect(paths.some((p) => p.includes("/next"))).toBe(true);
    expect(paths.some((p) => p.includes("/browse"))).toBe(true);
    // LRCLIB and NetEase were never asked.
    expect(paths.some((p) => p.includes("lrclib"))).toBe(false);
    expect(paths.some((p) => p.includes("163.com"))).toBe(false);
  });

  it("falls back to the timed chain when YouTube has nothing", async () => {
    // Synced lyrics still apply: no YouTube shelf means the chain answers,
    // exactly the fallback a YouTube Music default promises.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITHOUT_LYRICS, null),
      provider: "youtube",
    });
    await settle();

    expect(harness.calls.some((url) => url.includes("/next"))).toBe(true);
    expect(harness.calls.some((url) => url.includes("lrclib.net"))).toBe(true);
    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
  });

  it("delivers YouTube's own synced lyrics as a timed set", async () => {
    // The mobile client's cue times are the karaoke data the phone renders:
    // under a YouTube Music default the plugin fetches them, and the layer's
    // highlight follows them — the set lands in the store as timed.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITH_LYRICS, TIMED_BROWSE),
      provider: "youtube",
    });
    await settle();

    expect(harness.store.get().lyrics).toEqual({
      kind: "timed",
      lines: [
        { startTimeMs: 0, text: "♪" },
        { startTimeMs: 18_810, text: "first line" },
        { startTimeMs: 24_170, text: "second line" },
      ],
    });
    expect(harness.store.lyricsWrites()).toHaveLength(1);
  });

  it("labels YouTube's own synced set as youtube in the picker", async () => {
    // The source record is what the layer's picker reads: a timed set
    // fetched from the mobile client is YouTube's own sync, not "LRCLIB" —
    // the old guess labelled every timed set lrclib, which is the "started
    // with the lrclib provider" report.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITH_LYRICS, TIMED_BROWSE),
      provider: "youtube",
      fallback: false,
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
    expect(setSourceOf(harness.ctx, "one")).toBe("youtube");
  });

  it("labels the chain's answer with the provider that supplied it", async () => {
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITHOUT_LYRICS, null),
      provider: "youtube",
      fallback: true,
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
    expect(setSourceOf(harness.ctx, "one")).toBe("lrclib");
  });

  it("keeps the shelf without fallback and asks no one else", async () => {
    // The switch off means YouTube Music's own record stands: plain text on
    // screen, and the timed chain is never asked — the provider the listener
    // picked is the one whose answer shows.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITH_LYRICS, LYRICS_SHELF),
      provider: "youtube",
      fallback: false,
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "static" });
    expect(harness.calls.some((url) => url.includes("lrclib.net"))).toBe(false);
  });

  it("takes YouTube's plain text when only the desktop surface has it", async () => {
    // The desktop /next has a Lyrics tab the mobile one lacks ("Nessun
    // Dorma", The Greatest Tenors — measured live): the provider's own
    // plain text is fetched from the desktop browse, and with the switch
    // off it stands — the chain is never asked.
    const harness = createHarness({
      fetch: (url, init) => {
        // Route by the InnerTube client the request poses as: the mobile
        // ask answers no Lyrics tab, the desktop one names a shelf.
        const body = typeof init.body === "string" ? init.body : "";
        if (url.includes("/next")) {
          return Promise.resolve(
            answer(
              body.includes("ANDROID_MUSIC")
                ? NEXT_WITHOUT_LYRICS
                : NEXT_WITH_LYRICS,
              200
            )
          );
        }
        if (url.includes("/browse")) {
          return Promise.resolve(answer(LYRICS_SHELF, 200));
        }
        return timedAnswer();
      },
      provider: "youtube",
      fallback: false,
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "static" });
    expect(harness.calls.some((url) => url.includes("lrclib.net"))).toBe(false);
    // Two surfaces asked: four InnerTube calls (next+browse on each).
    expect(harness.calls.filter((url) => url.includes("/next"))).toHaveLength(
      2
    );
  });

  it("asks no one else when YouTube has no record and the switch is off", async () => {
    // THE regression: a track YouTube cannot answer (no lyrics tab, or the
    // fetch failed) used to fall through to the chain regardless of the
    // switch — the exact "switched to lrclib with fallback off" report. The
    // provider's nothing stands, and the store keeps whatever the resolver
    // captured for this track.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITHOUT_LYRICS, null),
      provider: "youtube",
      fallback: false,
    });
    await settle();

    expect(harness.calls.some((url) => url.includes("lrclib.net"))).toBe(false);
    expect(harness.calls.some((url) => url.includes("163.com"))).toBe(false);
    expect(harness.store.get().lyrics).toBeNull();
  });

  it("falls back to the chain when YouTube has nothing and the switch is on", async () => {
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITHOUT_LYRICS, null),
      provider: "youtube",
      fallback: true,
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
    expect(harness.calls.some((url) => url.includes("lrclib.net"))).toBe(true);
  });

  it("hands the track to the chain when the shelf is plain and fallback is on", async () => {
    // The switch on is the old behavior plus the explanation: a synced set
    // beats a plain one, so the chain is asked — and its timed set replaces
    // the shelf.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITH_LYRICS, LYRICS_SHELF),
      provider: "youtube",
      fallback: true,
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
    expect(harness.calls.some((url) => url.includes("lrclib.net"))).toBe(true);
  });

  it("keeps YouTube's own synced set without asking the chain", async () => {
    // The mobile client's cue times are the provider's own synced lyrics: no
    // fallback needed, the chain is not asked at all.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITH_LYRICS, TIMED_BROWSE),
      provider: "youtube",
      fallback: false,
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
    expect(harness.calls.some((url) => url.includes("lrclib.net"))).toBe(false);
  });

  it("retires the previous provider's timed set on a YouTube switch", async () => {
    // Switching to YouTube Music while a chain answer is on screen used to
    // keep displaying it (the "not respecting the provider" bug): the timed
    // set is the previous provider's write, so it is retired and YouTube's
    // own record takes over.
    const harness = createHarness({
      fetch: youtubeFetcher(NEXT_WITH_LYRICS, LYRICS_SHELF),
      provider: "lrclib",
      fallback: false,
    });
    await settle();
    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });

    harness.changeConfig("youtube");
    await settle();

    expect(harness.store.get().lyrics).toEqual({
      kind: "static",
      text: "YouTube's own lyric text\nsecond line",
    });
    // The InnerTube calls after the switch: /next + /browse, nothing else.
    const paths = harness.calls.map((url) => new URL(url).pathname);
    expect(paths.filter((p) => p.includes("/next"))).toHaveLength(1);
    expect(paths.filter((p) => p.includes("/browse"))).toHaveLength(1);
  });

  it("keeps YouTube's own shelf over the chain's answer when the switch is off", async () => {
    // The switch off pins the provider's own record: under a YouTube Music
    // default, a static shelf in the store (the resolver's own capture, or
    // the provider's own record) is never overwritten by the chain's timed
    // set. With the switch on a synced set beats the shelf (tested above).
    const harness = createHarness({
      provider: "youtube",
      fallback: false,
      initial: { lyrics: { kind: "static", text: "YouTube's shelf" } },
    });
    await settle();

    expect(harness.store.get().lyrics).toMatchObject({ kind: "static" });
    expect(harness.store.lyricsWrites()).toHaveLength(0);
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

  it("retries a failed lookup while the track is still playing", async () => {
    // One aborted request under a slow LRCLIB used to cost the whole track
    // its lyrics: the failure was logged, nothing was cached, and nothing
    // ever looked again. The chain now re-asks on a delay while the same
    // track is still the one playing.
    let asked = 0;
    const harness = createHarness({
      fetch: (_url) => {
        asked += 1;
        if (asked === 1) {
          return Promise.reject(new Error("This operation was aborted"));
        }
        return Promise.resolve(answer(timedRecord("[00:01.00]late line")));
      },
      retryDelayMs: 10,
    });
    await settle();

    // The first attempt went out and failed; no timed set reached the store.
    expect(asked).toBeGreaterThan(0);
    expect(harness.store.lyricsWrites()).toHaveLength(0);
    // The retry is pending: the empty state keeps saying "looking up".
    expect(isRetrying(harness.ctx, "one")).toBe(true);

    // After the retry delay the same track is looked up again, and the late
    // answer lands in the store.
    const afterFirstAttempt = asked;
    await delay(50);
    await settle();

    expect(asked).toBeGreaterThan(afterFirstAttempt);
    expect(harness.store.get().lyrics).toMatchObject({ kind: "timed" });
    expect(isRetrying(harness.ctx, "one")).toBe(false);
  });

  it("stops retrying once the bound is spent", async () => {
    let asked = 0;
    const harness = createHarness({
      fetch: (_url) => {
        asked += 1;
        return Promise.reject(new Error("no route to host"));
      },
      maxLookupRetries: 1,
      retryDelayMs: 10,
    });
    await settle();

    // The first attempt plus its retry, and then the flag settles: waiting
    // longer buys no further attempt.
    const afterBound = asked;
    expect(isRetrying(harness.ctx, "one")).toBe(true);
    await delay(100);
    await settle();

    expect(asked).toBeGreaterThan(afterBound);
    const afterRetry = asked;
    await delay(100);
    await settle();

    expect(asked).toBe(afterRetry);
    expect(isRetrying(harness.ctx, "one")).toBe(false);
    expect(harness.store.lyricsWrites()).toHaveLength(0);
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
