/**
 * The built-in SponsorBlock client (the alternative mode to the official
 * extension): it asks the public skipSegments API and seeks the video over a
 * segment when playback enters it.
 *
 * In Lounge the video facts come from the state store and the seek goes through
 * the playback seam, so no page-world script is needed.
 */
import type { LoungeState, LoungeStore } from "@lounge/core";
import type { PlaybackSeam } from "@lounge/plugin-kit";
import { z } from "zod";

import type { SponsorBlockCategory } from "./config";
import { sortSegments } from "./segments";
import type { Segment } from "./segments";

const submitterSchema = z.object({
  segment: z.tuple([z.number(), z.number()]),
});

const submissionsSchema = z.array(submitterSchema);

export interface FetchSegmentsOptions {
  readonly apiURL: string;
  readonly categories: readonly SponsorBlockCategory[];
  readonly videoId: string;
  readonly fetchImpl?: typeof fetch;
  readonly warn?: (...args: unknown[]) => void;
}

export const fetchSegments = async (
  options: FetchSegmentsOptions
): Promise<Segment[]> => {
  const base = options.apiURL.replace(/\/+$/u, "");
  const url = new URL(`${base}/api/skipSegments`);
  url.searchParams.set("videoID", options.videoId);
  url.searchParams.set("categories", JSON.stringify(options.categories));
  const warn =
    options.warn ??
    ((...args: unknown[]) => {
      console.warn("[sponsorblock]", ...args);
    });
  try {
    const doFetch = options.fetchImpl ?? fetch;
    const response = await doFetch(url, {
      headers: { Accept: "application/json" },
      redirect: "follow",
    });
    if (response.status !== 200) {
      return [];
    }
    const parsed = submissionsSchema.safeParse(await response.json());
    if (!parsed.success) {
      return [];
    }
    return sortSegments(parsed.data.map((submission) => submission.segment));
  } catch (error: unknown) {
    warn("SponsorBlock request failed", error);
    return [];
  }
};

export interface NativeSkipperOptions {
  readonly apiURL: string;
  readonly categories: readonly SponsorBlockCategory[];
  readonly fetchImpl?: typeof fetch;
  readonly playback: PlaybackSeam;
  readonly stateStore: LoungeStore;
  readonly warn?: (...args: unknown[]) => void;
  readonly now?: () => number;
}

const MAX_CACHED_VIDEOS = 50;
const SEEK_ECHO_MS = 3000;

/**
 * Starts native segment skipping for the current playback state; returns the
 * disposer. When the host playback seam cannot seek, logs once and stays off.
 */
export const startNativeSkipper = (
  options: NativeSkipperOptions
): (() => void) => {
  const warn =
    options.warn ??
    ((...args: unknown[]) => {
      console.warn("[sponsorblock]", ...args);
    });
  const { playback, stateStore } = options;
  const { seek } = playback;
  if (seek === undefined) {
    warn("playback seam cannot seek; native SponsorBlock client is off");
    return () => {
      // Feature detected as unavailable; nothing is attached to stop.
    };
  }
  const clock = options.now ?? Date.now;
  const segmentsByVideo = new Map<string, Segment[]>();
  const loading = new Set<string>();
  let currentVideoId: string | null = null;
  let lastSeekKey = "";
  let lastSeekAt = 0;
  let disposed = false;

  const seekIfInSegment = (state: LoungeState): void => {
    const videoId = state.track?.videoId;
    if (videoId === undefined || state.playback.paused) {
      return;
    }
    const segments = segmentsByVideo.get(videoId);
    if (segments === undefined) {
      return;
    }
    const position = state.playback.currentTime;
    const hit = segments.find(
      ([start, end]) => position >= start && position < end
    );
    if (hit === undefined) {
      return;
    }
    const key = `${videoId}:${hit[0]}:${hit[1]}`;
    const now = clock();
    if (key === lastSeekKey && now - lastSeekAt < SEEK_ECHO_MS) {
      return;
    }
    lastSeekKey = key;
    lastSeekAt = now;
    seek(hit[1]);
  };

  const load = (videoId: string): void => {
    if (segmentsByVideo.has(videoId) || loading.has(videoId) || disposed) {
      return;
    }
    loading.add(videoId);
    void (async () => {
      const segments = await fetchSegments({
        apiURL: options.apiURL,
        categories: options.categories,
        ...(options.fetchImpl === undefined
          ? {}
          : { fetchImpl: options.fetchImpl }),
        videoId,
        warn,
      });
      loading.delete(videoId);
      if (disposed) {
        return;
      }
      segmentsByVideo.set(videoId, segments);
      while (segmentsByVideo.size > MAX_CACHED_VIDEOS) {
        const oldest = segmentsByVideo.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        segmentsByVideo.delete(oldest);
      }
      if (currentVideoId === videoId) {
        seekIfInSegment(stateStore.get());
      }
    })();
  };

  const observe = (state: LoungeState): void => {
    const videoId = state.track?.videoId ?? null;
    if (videoId !== currentVideoId) {
      currentVideoId = videoId;
      lastSeekKey = "";
      lastSeekAt = 0;
      if (videoId !== null) {
        load(videoId);
      }
    }
    seekIfInSegment(state);
  };

  const unsubscribe = stateStore.subscribe((state) => {
    observe(state);
  });
  observe(stateStore.get());

  return () => {
    disposed = true;
    unsubscribe();
  };
};
