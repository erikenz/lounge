/**
 * Facts store for recent player responses.
 *
 * Player responses are FACTS, not playback. Keeping the last N facts lets the
 * resolver map a video element's duration (the only trustworthy in-page signal)
 * back to a track, even when prefetches for other videos arrived in between.
 */

import type { Track } from "../types";

export const RECENT_TRACKS_CAPACITY = 10;
/** Duration matches within one second resolve a fresh start. */
export const TRACK_DURATION_TOLERANCE_SECONDS = 1;

export interface RecentTracks {
  /** Records/refreshes a fact. Oldest entries beyond capacity are evicted. */
  record: (track: Track) => void;
  get: (videoId: string) => Track | undefined;
  /** Oldest first; the last entry is the most recently observed. */
  all: () => readonly Track[];
  /** Facts whose duration is within `toleranceSeconds` of `duration`. */
  matchDuration: (
    duration: number,
    toleranceSeconds?: number
  ) => readonly Track[];
  size: () => number;
}

export const createRecentTracks = (
  capacity: number = RECENT_TRACKS_CAPACITY
): RecentTracks => {
  const tracks = new Map<string, Track>();

  const record = (track: Track): void => {
    // Re-insert so the map's insertion order stays "oldest observed first".
    tracks.delete(track.videoId);
    tracks.set(track.videoId, track);
    while (tracks.size > capacity) {
      const oldest = tracks.keys().next();
      if (oldest.done) {
        break;
      }
      tracks.delete(oldest.value);
    }
  };

  const get = (videoId: string): Track | undefined => tracks.get(videoId);

  const all = (): readonly Track[] => [...tracks.values()];

  const matchDuration = (
    duration: number,
    toleranceSeconds: number = TRACK_DURATION_TOLERANCE_SECONDS
  ): readonly Track[] => {
    if (!Number.isFinite(duration) || duration <= 0) {
      return [];
    }
    return all().filter(
      (track) =>
        track.lengthSeconds > 0 &&
        Math.abs(track.lengthSeconds - duration) <= toleranceSeconds
    );
  };

  const size = (): number => tracks.size;

  return { record, get, all, matchDuration, size };
};
