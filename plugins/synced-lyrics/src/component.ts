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
  const media = Number.isFinite(playbackDuration) ? playbackDuration : 0;
  return media > 0 ? media : track.lengthSeconds;
};

const queryFor = (
  track: StoreTrack,
  playbackDuration: number
): LrclibQuery => ({
  artist: artistFor(track.author),
  durationSeconds: Math.round(durationFor(track, playbackDuration)),
  title: titleFor(track.title),
});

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

    /**
     * Resolved answers, `null` included: "no source has anything" is worth
     * caching. The answer names the provider that supplied the lines, which
     * is what the layer's picker displays.
     */
    const cache = new Map<string, TimedAnswer | null>();
    /** Video ids already in flight, so a replay cannot open a second request. */
    const loading = new Set<string>();
    /** Video ids whose failure was already reported. */
    const reported = new Set<string>();

    let disposed = false;
    let lastVideoId: string | null = null;
    let owned: OwnedLyrics | null = null;
    let writes = { count: 0, videoId: "" };

    const remember = (videoId: string, answer: TimedAnswer | null): void => {
      // Re-inserting moves the entry to the young end of the Map's order.
      cache.delete(videoId);
      cache.set(videoId, answer);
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
        if (!oldest.done) {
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
      if (ctx.stateStore.get().lyrics?.kind === "timed") {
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
      const query = queryFor(track, ctx.stateStore.get().playback.duration);
      try {
        const answer = await fetchTimedLyrics(query, {
          fetch: fetchLyrics,
          // The configured default names who is asked first; the lookup falls
          // back to the other timed sources when that one has nothing.
          provider: readConfig(ctx).provider,
          timeoutMs: options.timeoutMs,
        });
        remember(track.videoId, answer);
        adopt(track, answer);
      } catch (error: unknown) {
        // Not cached: a replay of the same track is allowed to try again.
        const reason = error instanceof Error ? error.message : String(error);
        reportOnce(
          track.videoId,
          `lyrics lookup failed for ${track.title}: ${reason}`
        );
      } finally {
        loading.delete(track.videoId);
      }
    };

    const startTrack = (track: StoreTrack): void => {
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
    const { provider: initialProvider } = readConfig(ctx);
    let provider = initialProvider;
    const unsubscribeProvider = ctx.onConfigChange(() => {
      const { provider: next } = readConfig(ctx);
      if (next === provider) {
        return;
      }
      provider = next;
      const current = ctx.stateStore.get().track;
      if (current === null || disposed) {
        return;
      }
      cache.delete(current.videoId);
      if (!loading.has(current.videoId)) {
        void load(current);
      }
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
    };
  };
};
