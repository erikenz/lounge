/**
 * `stats-for-nerds`: an in-page overlay with track details YouTube Music does
 * not show while the song plays — play/view counts, genre from the keyless
 * iTunes Search API, subgenres from MusicBrainz, Wikipedia and optional
 * Discogs, optional Last.fm global counters, and live technical stats from the
 * `<video>` element.
 */
import { setTimeout as delay } from "node:timers/promises";

import { createInnerTubeSession, sessionCookieString } from "@lounge/innertube";
import type {
  PluginComponent,
  PluginContext,
  PluginDefinition,
} from "@lounge/plugin-kit";
import { z } from "zod";

import { renderStatsScript, renderStatsTeardownScript } from "./script";
import type { LastFmStatsPayload, StatsPayload } from "./script";
import {
  discogsSearchUrl,
  itunesSearchUrl,
  lastFmUrl,
  mergeSubgenres,
  musicBrainzLookupUrl,
  musicBrainzSearchUrl,
  parseDiscogsStyles,
  parseItunesGenre,
  parseLastFmStats,
  parseMusicBrainzRecordingIds,
  parseMusicBrainzSubgenres,
  parseWikipediaGenres,
  parseWikipediaPageTitle,
  parseYouTubeStats,
  wikipediaParseUrl,
  wikipediaSearchUrl,
} from "./stats";
import type { YouTubeTrackStats } from "./stats";

const LAST_FM_KEY_PATH = "lastFmApiKey";
const DISCOGS_TOKEN_PATH = "discogsToken";
const MUSIC_ORIGIN = "https://music.youtube.com";
const FETCH_TIMEOUT_MS = 5000;
const MUSICBRAINZ_INTERVAL_MS = 1200;
const MUSICBRAINZ_MAX_ATTEMPTS = 3;
const MUSICBRAINZ_USER_AGENT =
  "LoungeMusic/0.11.0 (https://github.com/erikenz/lounge)";
const DISCOGS_USER_AGENT =
  "LoungeMusic/0.11.0 +https://github.com/erikenz/lounge";
const WIKIPEDIA_USER_AGENT =
  "LoungeMusic/0.11.0 (https://github.com/erikenz/lounge)";

export interface StatsComponentOptions {
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

interface TrackInfo {
  readonly author: string;
  readonly title: string;
  readonly videoId: string;
}

interface LastFmResult {
  readonly data: LastFmStatsPayload | null;
  readonly status: string;
}

const readLastFmKey = (ctx: PluginContext): string => {
  const stored = ctx.get(LAST_FM_KEY_PATH);
  return typeof stored === "string" ? stored.trim() : "";
};

const readDiscogsToken = (ctx: PluginContext): string => {
  const stored = ctx.get(DISCOGS_TOKEN_PATH);
  return typeof stored === "string" ? stored.trim() : "";
};

export const createComponent =
  (options: StatsComponentOptions = {}): PluginComponent =>
  (ctx: PluginContext) => {
    const { inject } = ctx;
    if (inject === undefined) {
      console.warn(
        "[stats-for-nerds] host has no page-injection seam; stats overlay is inactive"
      );
    }
    const fetchImpl = options.fetch ?? globalThis.fetch;
    const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;

    const fetchJson = async (
      url: string,
      headers: Readonly<Record<string, string>> = {}
    ): Promise<unknown> => {
      if (fetchImpl === undefined) {
        throw new Error("no fetch available");
      }
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
      try {
        const response = await fetchImpl(url, {
          headers: { Accept: "application/json", ...headers },
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return await response.json();
      } finally {
        clearTimeout(timer);
      }
    };

    const cookieString = async (): Promise<string> => {
      const { cookies } = ctx;
      if (cookies === undefined) {
        return "";
      }
      try {
        return sessionCookieString(await cookies.read(MUSIC_ORIGIN));
      } catch {
        return "";
      }
    };

    const fetchYouTubeStats = async (
      videoId: string
    ): Promise<YouTubeTrackStats> => {
      try {
        const session = await createInnerTubeSession(await cookieString());
        const response = await session.execute("/player", { videoId });
        return parseYouTubeStats(response.data);
      } catch {
        return { viewCount: null };
      }
    };

    const genreCache = new Map<string, string | null>();

    const fetchGenre = async (track: TrackInfo): Promise<string | null> => {
      if (genreCache.has(track.videoId)) {
        return genreCache.get(track.videoId) ?? null;
      }
      try {
        const data = await fetchJson(
          itunesSearchUrl(track.author, track.title)
        );
        const genre = parseItunesGenre(data, track.title, track.author);
        if (genre !== null) {
          genreCache.set(track.videoId, genre);
        }
        return genre;
      } catch {
        return null;
      }
    };

    const fetchLastFm = async (
      track: TrackInfo,
      key: string
    ): Promise<LastFmResult> => {
      try {
        const data = await fetchJson(lastFmUrl(key, track.author, track.title));
        const parsed = parseLastFmStats(data);
        return {
          data: {
            listeners: parsed.listeners,
            playcount: parsed.playcount,
            tags: parsed.tags,
          },
          status: parsed.error ?? "",
        };
      } catch {
        return {
          data: { listeners: null, playcount: null, tags: [] },
          status: "Last.fm unavailable.",
        };
      }
    };

    const discogsCache = new Map<string, readonly string[]>();
    const musicBrainzCache = new Map<string, readonly string[]>();
    let musicBrainzQueue: Promise<unknown> = Promise.resolve();
    let lastMusicBrainzAt = 0;
    let generation = 0;

    interface MusicBrainzAttempt {
      readonly data: unknown;
      readonly ok: boolean;
      readonly retryAfterMs: number | null;
    }

    const fetchMusicBrainzAttempt = async (
      url: string
    ): Promise<MusicBrainzAttempt> => {
      if (fetchImpl === undefined) {
        throw new Error("no fetch available");
      }
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
      try {
        const response = await fetchImpl(url, {
          headers: {
            Accept: "application/json",
            "User-Agent": MUSICBRAINZ_USER_AGENT,
          },
          signal: controller.signal,
        });
        if (response.ok) {
          return { data: await response.json(), ok: true, retryAfterMs: null };
        }
        const retryAfter = response.headers.get("retry-after");
        const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
        return {
          data: null,
          ok: false,
          retryAfterMs:
            Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null,
        };
      } finally {
        clearTimeout(timer);
      }
    };

    const scheduleMusicBrainz = <T>(task: () => Promise<T>): Promise<T> => {
      const run = (async () => {
        await musicBrainzQueue;
        const elapsed = Date.now() - lastMusicBrainzAt;
        if (elapsed < MUSICBRAINZ_INTERVAL_MS) {
          await delay(MUSICBRAINZ_INTERVAL_MS - elapsed);
        }
        try {
          return await task();
        } finally {
          lastMusicBrainzAt = Date.now();
        }
      })();
      musicBrainzQueue = run.catch(() => null);
      return run;
    };

    const fetchMusicBrainzJson = async (url: string): Promise<unknown> => {
      for (let attempt = 0; attempt < MUSICBRAINZ_MAX_ATTEMPTS; attempt += 1) {
        // oxlint-disable-next-line no-await-in-loop -- retries wait for MusicBrainz's rate limit and Retry-After.
        const outcome = await scheduleMusicBrainz(() =>
          fetchMusicBrainzAttempt(url)
        );
        if (outcome.ok) {
          return outcome.data;
        }
        if (attempt + 1 < MUSICBRAINZ_MAX_ATTEMPTS) {
          // oxlint-disable-next-line no-await-in-loop -- backoff between attempts is sequential by design.
          await delay(outcome.retryAfterMs ?? (attempt + 1) * 1500);
        }
      }
      throw new Error("MusicBrainz unavailable");
    };

    const fetchMusicBrainz = async (
      track: TrackInfo,
      current: number
    ): Promise<readonly string[]> => {
      const cached = musicBrainzCache.get(track.videoId);
      if (cached !== undefined) {
        return cached;
      }
      try {
        if (current !== generation) {
          return [];
        }
        const searchData = await fetchMusicBrainzJson(
          musicBrainzSearchUrl(track.author, track.title)
        );
        if (current !== generation) {
          return [];
        }
        const recordingIds = parseMusicBrainzRecordingIds(
          searchData,
          track.title,
          track.author
        ).slice(0, 2);
        for (const recordingId of recordingIds) {
          if (current !== generation) {
            return [];
          }
          // oxlint-disable-next-line no-await-in-loop -- lookups are sequential to respect MusicBrainz's 1 req/s limit.
          const lookupData = await fetchMusicBrainzJson(
            musicBrainzLookupUrl(recordingId)
          );
          if (current !== generation) {
            return [];
          }
          const subgenres = parseMusicBrainzSubgenres(lookupData);
          if (subgenres.length > 0) {
            musicBrainzCache.set(track.videoId, subgenres);
            return subgenres;
          }
        }
        musicBrainzCache.set(track.videoId, []);
        return [];
      } catch {
        return [];
      }
    };

    const fetchDiscogsStyles = async (
      track: TrackInfo,
      token: string
    ): Promise<readonly string[]> => {
      if (token === "") {
        return [];
      }
      const cacheKey = `${track.videoId}:${token}`;
      const cached = discogsCache.get(cacheKey);
      if (cached !== undefined) {
        return cached;
      }
      try {
        const data = await fetchJson(
          discogsSearchUrl(track.author, track.title),
          {
            Authorization: `Discogs token=${token}`,
            "User-Agent": DISCOGS_USER_AGENT,
          }
        );
        const styles = parseDiscogsStyles(data);
        discogsCache.set(cacheKey, styles);
        return styles;
      } catch {
        return [];
      }
    };

    const wikipediaCache = new Map<string, readonly string[]>();
    const fetchWikipediaSubgenres = async (
      track: TrackInfo
    ): Promise<readonly string[]> => {
      const cached = wikipediaCache.get(track.videoId);
      if (cached !== undefined) {
        return cached;
      }
      try {
        const searchData = await fetchJson(
          wikipediaSearchUrl(track.author, track.title),
          { "User-Agent": WIKIPEDIA_USER_AGENT }
        );
        const pageTitle = parseWikipediaPageTitle(
          searchData,
          track.title,
          track.author
        );
        if (pageTitle === null) {
          wikipediaCache.set(track.videoId, []);
          return [];
        }
        const parseData = await fetchJson(wikipediaParseUrl(pageTitle), {
          "User-Agent": WIKIPEDIA_USER_AGENT,
        });
        const genres = parseWikipediaGenres(parseData);
        wikipediaCache.set(track.videoId, genres);
        return genres;
      } catch {
        return [];
      }
    };

    const push = (payload: StatsPayload | null): void => {
      if (inject !== undefined) {
        void inject.page(renderStatsScript(payload));
      }
    };

    const load = (track: TrackInfo): void => {
      generation += 1;
      const current = generation;
      const key = readLastFmKey(ctx);
      const discogsToken = readDiscogsToken(ctx);
      const hasLastFm = key !== "";
      const lastFmPromise: Promise<LastFmResult> = hasLastFm
        ? fetchLastFm(track, key)
        : Promise.resolve({ data: null, status: "" });
      const base: StatsPayload = {
        author: track.author,
        genre: null,
        lastFm: hasLastFm
          ? { listeners: null, playcount: null, tags: [] }
          : null,
        lastFmStatus: hasLastFm ? "Loading…" : "",
        subgenres: null,
        title: track.title,
        videoId: track.videoId,
        viewCount: null,
      };
      push(base);
      void (async () => {
        const [yt, genre, lastFm, discogs, wikipedia] = await Promise.all([
          fetchYouTubeStats(track.videoId),
          fetchGenre(track),
          lastFmPromise,
          fetchDiscogsStyles(track, discogsToken),
          fetchWikipediaSubgenres(track),
        ]);
        if (current !== generation) {
          return;
        }
        const cachedMusicBrainz = musicBrainzCache.get(track.videoId);
        let partialSubgenres: readonly string[] | null;
        if (cachedMusicBrainz === undefined) {
          const fastSubgenres = mergeSubgenres(discogs, wikipedia);
          partialSubgenres = fastSubgenres.length > 0 ? fastSubgenres : null;
        } else {
          partialSubgenres = mergeSubgenres(
            discogs,
            cachedMusicBrainz,
            wikipedia
          );
        }
        const partial: StatsPayload = {
          ...base,
          genre,
          lastFm: lastFm.data,
          lastFmStatus: lastFm.status,
          subgenres: partialSubgenres,
          viewCount: yt.viewCount,
        };
        push(partial);
        const musicBrainz = await fetchMusicBrainz(track, current);
        if (current !== generation) {
          return;
        }
        const subgenres = mergeSubgenres(discogs, musicBrainz, wikipedia);
        if (JSON.stringify(subgenres) !== JSON.stringify(partialSubgenres)) {
          push({ ...partial, subgenres });
        }
      })();
    };

    const currentTrack = () => ctx.stateStore.get().track;
    let lastVideoId = currentTrack()?.videoId ?? null;
    let lastKey = readLastFmKey(ctx);
    let lastDiscogsToken = readDiscogsToken(ctx);

    const initial = currentTrack();
    if (initial === null) {
      push(null);
    } else {
      load(initial);
    }

    const unsubscribeState = ctx.stateStore.subscribe((state) => {
      const videoId = state.track?.videoId ?? null;
      if (videoId === lastVideoId) {
        return;
      }
      lastVideoId = videoId;
      if (state.track === null) {
        generation += 1;
        push(null);
        return;
      }
      load(state.track);
    });

    const unsubscribeConfig = ctx.onConfigChange(() => {
      const nextKey = readLastFmKey(ctx);
      const nextDiscogsToken = readDiscogsToken(ctx);
      if (nextKey === lastKey && nextDiscogsToken === lastDiscogsToken) {
        return;
      }
      lastKey = nextKey;
      lastDiscogsToken = nextDiscogsToken;
      const track = currentTrack();
      if (track !== null) {
        load(track);
      }
    });

    return () => {
      generation += 1;
      unsubscribeState();
      unsubscribeConfig();
      if (inject !== undefined) {
        void inject.page(renderStatsTeardownScript());
      }
    };
  };

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component: createComponent(),
  config: {
    schema: z.object({
      [DISCOGS_TOKEN_PATH]: z.string().default(""),
      [LAST_FM_KEY_PATH]: z.string().default(""),
    }),
  },
  description:
    "Shows track play counts, genre and subgenres from MusicBrainz, Wikipedia and optional Discogs, optional Last.fm stats, and live technical stats in an in-page overlay.",
  id: "stats-for-nerds",
  name: "Stats for nerds",
  settings: {
    fields: [
      {
        key: LAST_FM_KEY_PATH,
        label: "Last.fm API key (optional; Pro required for Last.fm stats)",
        type: "string",
      },
      {
        key: DISCOGS_TOKEN_PATH,
        label: "Discogs token (optional; adds subgenre styles)",
        type: "string",
      },
    ],
  },
};

export default plugin;
