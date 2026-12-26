/**
 * `synced-lyrics`' component: fetches LRCLIB's timed lyrics on track start.
 *
 * Until now the plugin owned no data path — the integration core wrote lyrics
 * into the store and the panel rendered them. LRCLIB is the one thing the app
 * cannot produce on its own (YouTube's own lyrics are only ever a static text
 * shelf), so this component is a small second writer with three rules:
 *
 * 1. **Only timed lyrics.** A track LRCLIB has nothing for leaves the store
 *    exactly as it was: YouTube's static shelf stays on screen instead of being
 *    replaced by nothing.
 * 2. **Never fight the resolver.** Timed lyrics already in the store win — that
 *    is the transcript path, which is better data (real cues from this very
 *    video) and still upgrades whatever this component wrote. It re-asserts only
 *    against an untimed write for the track it owns, bounded to
 *    {@link MAX_WRITES_PER_TRACK} writes so two writers cannot ping-pong.
 * 3. **No failures reach the store.** A timeout, a 500 or a broken payload is
 *    logged once per track and otherwise ignored; nothing throws at the runtime.
 *
 * The re-assert is the same shape as `channel-defaults`' volume re-assert: the
 * resolver may write `lyrics` for the same track *after* this component wrote
 * its timed set (a browse response that lands late), and the store has no
 * priority rule, so the component restates its answer once per foreign write.
 */
import type {
  PluginComponent,
  PluginContext,
  PluginDisposer,
} from "@lounge/plugin-kit";

import { readConfig } from "./config";
import { artistFor, titleFor } from "./lrclib";
import type { LrclibQuery, TimedLine } from "./lrclib";
import { fetchTimedLyrics } from "./provider";
import type { LyricsFetch, TimedAnswer } from "./provider";
import { fetchYouTubeRecord } from "./youtube";

/** Tracks remembered per session; a replay of any of them costs nothing. */
export const CACHE_CAPACITY = 50;

/** The initial write plus at most two re-asserts, then a foreign write stands. */
export const MAX_WRITES_PER_TRACK = 3;

/** The track facts this component reads off the store. */
interface StoreTrack {
  readonly author: string;
  readonly lengthSeconds: number;
  readonly title: string;
  readonly videoId: string;
}

export interface SyncedLyricsComponentOptions {
  /** Injected in tests; the app runs on the main process's `fetch`. */
  readonly fetch?: LyricsFetch;
  /** One line per failure, once per track. Defaults to `console.warn`. */
  readonly log?: (message: string) => void;
  readonly timeoutMs?: number;
  /**
   * Failed lookups on one track get this many more attempts, on a delay that
   * grows per attempt. The defaults are tuned for real playback; tests shrink
   * both so a retry is observable without sleeping through real seconds.
   */
  readonly maxLookupRetries?: number;
  readonly retryDelayMs?: number;
}

/** The timed set this component owns right now, if any. */
interface OwnedLyrics {
  readonly lines: readonly TimedLine[];
  readonly videoId: string;
}

/**
 * The duration to ask LRCLIB with.
 *
 * `track.lengthSeconds` is what the page published for this video and is there
 * from the first state; `playback.duration` comes from the media element and is
 * `0` until it is ready, so it only overrides when it knows something.
 */
const durationFor = (track: StoreTrack, playbackDuration: number): number => {
  // The page-published length wins, and the media element's duration only
  // fills in when the track has none. The element's duration is whatever
  // stream the player last loaded — across a Song/Video toggle or a preloaded
  // next track it is another upload's timeline entirely (live session: 813 s
  // for a 250 s track) — and a query duration that far off makes LRCLIB's
  // search tolerance gate reject every record, which reads as "no lyrics".
  // The page's lengthSeconds comes from the player's own metadata and is
  // there from the first state.
  const page = Number.isFinite(track.lengthSeconds) ? track.lengthSeconds : 0;
  if (page > 0) {
    return page;
  }
  return Number.isFinite(playbackDuration) ? playbackDuration : 0;
};

const queryFor = (
  track: StoreTrack,
  playbackDuration: number
): LrclibQuery => ({
  artist: artistFor(track.author),
  durationSeconds: Math.round(durationFor(track, playbackDuration)),
  title: titleFor(track.title),
});

/**
 * The in-flight lookup set of each context's component, so the page path can
 * word the empty state honestly ("looking up…" while a request runs, "no
 * synced lyrics" only once the chain answered nothing).
 */
const loadingByContext = new WeakMap<PluginContext, ReadonlySet<string>>();

/**
 * Which source supplied the lyric set currently on screen, per context.
 *
 * The store's lyric shape carries no provider, and the layer's picker must
 * name the source the listener is looking at — a YouTube Music timed record
 * fetched from the mobile client is not "LRCLIB" just because it is timed.
 * One entry per context: the current track's set source.
 */
const sourceByContext = new WeakMap<
  PluginContext,
  { readonly videoId: string; readonly source: SetSource }
>();

/** The sources the layer's picker can name. */
export type SetSource = "lrclib" | "netease" | "youtube";

/**
 * The source of the set the store currently holds for a track, or `null`
 * when nothing was written.
 *
 * @param ctx - the plugin context the component runs under
 * @param videoId - the playing track
 * @returns the recorded source, or null for "nothing recorded"
 */
export const setSourceOf = (
  ctx: PluginContext,
  videoId: string
): SetSource | null => {
  const entry = sourceByContext.get(ctx);
  if (entry === undefined || entry.videoId !== videoId) {
    return null;
  }
  return entry.source;
};

/** Records the source of the set about to be written for a track. */
const recordSource = (
  ctx: PluginContext,
  videoId: string,
  source: SetSource
): void => {
  sourceByContext.set(ctx, { videoId, source });
};

/** Forgets the record: the set it named is no longer on screen. */
const clearSource = (ctx: PluginContext): void => {
  sourceByContext.delete(ctx);
};

/** Whether the component of {@link ctx} still has a lookup running. */
export const isLookingUp = (ctx: PluginContext, videoId: string): boolean =>
  loadingByContext.get(ctx)?.has(videoId) ?? false;

/**
 * The retry-pending set of each context's component: a lookup that failed and
 * is waiting for its next attempt. The page path words the gap the same as an
 * in-flight lookup — a retry is the lookup, not an answer.
 */
const retryingByContext = new WeakMap<PluginContext, ReadonlySet<string>>();

/** Whether the component of {@link ctx} has a retry scheduled. */
export const isRetrying = (ctx: PluginContext, videoId: string): boolean =>
  retryingByContext.get(ctx)?.has(videoId) ?? false;

/** Failed lookups get this many more shots on the same track. */
export const MAX_LOOKUP_RETRIES = 2;

/** Delay before the first retry; later ones wait longer. */
export const RETRY_DELAY_MS = 5000;

export const createComponent = (
  options: SyncedLyricsComponentOptions = {}
): PluginComponent => {
  const log =
    options.log ??
    ((message: string): void => {
      console.warn(`[synced-lyrics] ${message}`);
    });

  return (ctx: PluginContext): PluginDisposer => {
    const fetchLyrics: LyricsFetch | undefined =
      options.fetch ??
      (typeof globalThis.fetch === "function" ? globalThis.fetch : undefined);
    const maxRetries = options.maxLookupRetries ?? MAX_LOOKUP_RETRIES;
    const retryDelay = options.retryDelayMs ?? RETRY_DELAY_MS;

    /**
     * Resolved answers. `null` is deliberately NOT cached: an empty answer may
     * be a transient miss (a rate-limited request, a track that started before
     * the network was ready), and caching it would pin "no lyrics" for the
     * whole session — the reported "synced lyrics just stop working" bug.
     * Every revisit retries. The answer names the provider that supplied the
     * lines, which is what the layer's picker displays.
     */
    const cache = new Map<string, TimedAnswer>();
    /** Video ids already in flight, so a replay cannot open a second request. */
    const loading = new Set<string>();
    /** Video ids whose failure was already reported. */
    const reported = new Set<string>();
    /** Video ids with a retry scheduled, and how many they have spent. */
    const retrying = new Set<string>();
    const retrySpent = new Map<string, number>();
    /** Live retry timers, so a dispose stops a retry from firing. */
    const retryTimers = new Set<ReturnType<typeof setTimeout>>();
    /** The YouTube lookup's deadline: both InnerTube calls share it. */
    const youtubeController = new AbortController();

    // Published for the page path's empty-state wording; removed on dispose so
    // a disposed context reads as "not looking up".
    loadingByContext.set(ctx, loading);
    retryingByContext.set(ctx, retrying);

    let disposed = false;
    let lastVideoId: string | null = null;
    let owned: OwnedLyrics | null = null;
    let writes = { count: 0, videoId: "" };

    const remember = (videoId: string, answer: TimedAnswer | null): void => {
      // `null` is not cached (see the cache's doc): an empty answer retries on
      // the next visit, so a transient miss cannot pin "no lyrics" for a
      // session. Re-inserting moves the entry to the young end of the order.
      cache.delete(videoId);
      if (answer !== null) {
        cache.set(videoId, answer);
      }
      for (const oldest of cache.keys()) {
        if (cache.size <= CACHE_CAPACITY) {
          break;
        }
        cache.delete(oldest);
      }
    };

    const reportOnce = (videoId: string, message: string): void => {
      if (reported.has(videoId)) {
        return;
      }
      reported.add(videoId);
      if (reported.size > CACHE_CAPACITY) {
        const oldest = reported.values().next();
        if (oldest.done !== true) {
          reported.delete(oldest.value);
        }
      }
      log(message);
    };

    /**
     * Writes the owned timed set when the store is showing something else.
     *
     * The three guards are what keep this a one-shot per foreign write: the
     * lyrics are already timed (ours, or the resolver's better transcript), the
     * owned set belongs to another track, or the per-track write budget is
     * spent.
     */
    const assertTimed = (videoId: string): void => {
      const current = owned;
      if (current === null || current.videoId !== videoId) {
        return;
      }
      const stored = ctx.stateStore.get().lyrics;
      if (stored?.kind === "timed") {
        return;
      }
      // The configured provider is respected here too: a YouTube Music
      // default with the fallback switch off means the store's static shelf
      // IS the answer the listener asked for (YouTube's own record), and the
      // chain's timed set must not overwrite it. With the switch on, a synced
      // set beats the plain shelf — that is what the switch asks for.
      if (provider === "youtube" && !fallback && stored?.kind === "static") {
        return;
      }
      const used = writes.videoId === videoId ? writes.count : 0;
      if (used >= MAX_WRITES_PER_TRACK) {
        return;
      }
      writes = { count: used + 1, videoId };
      ctx.stateStore.update({
        lyrics: { kind: "timed", lines: [...current.lines] },
      });
    };

    /** Adopts an answer for the track that is still playing. */
    const adopt = (track: StoreTrack, answer: TimedAnswer | null): void => {
      if (disposed || answer === null || answer.lines.length === 0) {
        return;
      }
      if (track.videoId !== lastVideoId) {
        return;
      }
      owned = { lines: answer.lines, videoId: track.videoId };
      assertTimed(track.videoId);
    };

    const load = async (track: StoreTrack): Promise<void> => {
      if (fetchLyrics === undefined) {
        return;
      }
      loading.add(track.videoId);
      try {
        if (provider === "youtube") {
          // The provider's own record first: YouTube's shelf, fetched the
          // way the host page does (see `./youtube`). Static, so the layer
          // renders it with the translations; only when YouTube has nothing
          // does the timed chain answer below.
          const record = await fetchYouTubeRecord(track.videoId, {
            fetch: fetchLyrics,
            signal: youtubeController.signal,
          });
          if (record !== null) {
            // Synced lines come from the mobile client's cue times; the
            // static text is YouTube's unsynced shelf. Both render in the
            // layer's own view, with the translations. The fallback switch
            // decides the static case: on, the timed chain may still answer;
            // off, the shelf stands as the configured provider's own record.
            recordSource(ctx, track.videoId, "youtube");
            if (record.kind === "timed") {
              ctx.stateStore.update({
                lyrics: {
                  kind: "timed",
                  lines: record.lines.map((line) => ({
                    startTimeMs: line.startTimeMs,
                    text: line.text,
                  })),
                },
              });
              return;
            }
            ctx.stateStore.update({
              lyrics: { kind: "static", text: record.text },
            });
            // A plain shelf is YouTube's own record: with the fallback switch
            // off it stands, and the status line explains the missing sync.
            if (!readConfig(ctx).fallback) {
              return;
            }
          } else if (!readConfig(ctx).fallback) {
            // YouTube has no record for the track at all. The switch off
            // means its "nothing" stands: no other provider is asked. What is
            // already in the store stays — the resolver clears lyrics on a
            // track switch (see the core's resolver), so anything there
            // belongs to this track, and its own shelf capture is content.
            return;
          }
        }
        const query = queryFor(track, ctx.stateStore.get().playback.duration);
        const answer = await fetchTimedLyrics(query, {
          fetch: fetchLyrics,
          // The configured default names who is asked first; the lookup falls
          // back to the other timed sources when that one has nothing and the
          // fallback switch allows it.
          provider: readConfig(ctx).provider,
          fallback: readConfig(ctx).fallback,
          timeoutMs: options.timeoutMs,
        });
        if (answer !== null) {
          recordSource(ctx, track.videoId, answer.provider);
        }
        remember(track.videoId, answer);
        adopt(track, answer);
        // An answer ends the retry series: the bound is per track's failure
        // streak, not per session.
        retrySpent.delete(track.videoId);
      } catch (error: unknown) {
        // Not cached: a replay of the same track is allowed to try again — and
        // the same track retries on a delay. One aborted request under a slow
        // LRCLIB used to cost the whole track its lyrics (seen live: the tab
        // stayed on "Looking up lyrics…" until the song ended).
        const reason = error instanceof Error ? error.message : String(error);
        reportOnce(
          track.videoId,
          `lyrics lookup failed for ${track.title}: ${reason}`
        );
        scheduleRetry(track);
      } finally {
        loading.delete(track.videoId);
      }
    };

    /**
     * Schedules the failed track's next lookup, if any are left.
     *
     * The timer checks everything again at fire time: the track may have
     * changed, a cache entry may have landed another way, and a dispose must
     * silence the attempt entirely. The gap keeps the retry set filled, which
     * is what keeps the page wording the track as "looking up" instead of
     * flickering "no synced lyrics" between attempts.
     */
    const scheduleRetry = (track: StoreTrack): void => {
      if (disposed) {
        return;
      }
      const spent = retrySpent.get(track.videoId) ?? 0;
      if (spent >= maxRetries) {
        retrying.delete(track.videoId);
        return;
      }
      retrySpent.set(track.videoId, spent + 1);
      retrying.add(track.videoId);
      const delay = retryDelay * (spent + 1);
      const timer = setTimeout(() => {
        retryTimers.delete(timer);
        retrying.delete(track.videoId);
        if (
          disposed ||
          lastVideoId !== track.videoId ||
          cache.has(track.videoId) ||
          loading.has(track.videoId)
        ) {
          return;
        }
        void load(track);
      }, delay);
      retryTimers.add(timer);
    };

    const startTrack = (track: StoreTrack): void => {
      // The previous track's retry bookkeeping is dead weight: its timer is
      // silenced by the lastVideoId check at fire time, and its spent count
      // never matters again.
      if (lastVideoId !== null && lastVideoId !== track.videoId) {
        retrySpent.delete(lastVideoId);
        reported.delete(lastVideoId);
      }
      lastVideoId = track.videoId;
      owned = null;
      writes = { count: 0, videoId: track.videoId };
      const cached = cache.get(track.videoId);
      if (cached !== undefined) {
        adopt(track, cached);
        return;
      }
      if (loading.has(track.videoId)) {
        return;
      }
      void load(track);
    };

    /**
     * Re-fetches the current track when the configured provider changes.
     *
     * The picker and the settings write `provider`; a different default means
     * a different source is asked first, so the track's answer is looked up
     * again (the cached one came from the previous order). A same-value write
     * is filtered before this runs.
     */
    const { provider: initialProvider, fallback: initialFallback } =
      readConfig(ctx);
    let provider = initialProvider;
    let fallback = initialFallback;
    const unsubscribeProvider = ctx.onConfigChange(() => {
      const { provider: next, fallback: nextFallback } = readConfig(ctx);
      if (next === provider && nextFallback === fallback) {
        return;
      }
      provider = next;
      fallback = nextFallback;
      // Every cached answer came from the previous order: a YouTube Music
      // default that inherits LRCLIB's cached sets would display them
      // verbatim, which is exactly the "not respecting the provider" bug.
      cache.clear();
      const current = ctx.stateStore.get().track;
      if (current === null || disposed) {
        return;
      }
      // A timed set on screen is the previous provider's chain answer — the
      // resolver's own records are static shelves. Retire it so the switch is
      // real, then follow the new provider's flow. A static shelf stays: it
      // is unambiguously YouTube's own record.
      const stored = ctx.stateStore.get().lyrics;
      if (stored?.kind === "timed") {
        // Retire the component's own answer first: the clearing write
        // notifies this component's own subscription, and an un-retired
        // `owned` would re-assert the timed set synchronously.
        owned = null;
        writes = { count: 0, videoId: current.videoId };
        clearSource(ctx);
        ctx.stateStore.update({ lyrics: null });
      }
      if (loading.has(current.videoId)) {
        return;
      }
      void load(current);
    });

    const initial = ctx.stateStore.get().track;
    if (initial !== null) {
      startTrack(initial);
    }

    const unsubscribe = ctx.stateStore.subscribe((state) => {
      const { track } = state;
      if (track === null) {
        lastVideoId = null;
        owned = null;
        clearSource(ctx);
        return;
      }
      if (track.videoId !== lastVideoId) {
        startTrack(track);
        return;
      }
      // Same track: a lyric change may be the resolver replacing our timed set
      // with its static shelf, which is the case this component answers.
      assertTimed(track.videoId);
    });

    return () => {
      disposed = true;
      unsubscribe();
      unsubscribeProvider();
      for (const timer of retryTimers) {
        clearTimeout(timer);
      }
      retryTimers.clear();
      youtubeController.abort();
    };
  };
};
