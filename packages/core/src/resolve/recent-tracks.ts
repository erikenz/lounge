/**
 * Facts store for recent player responses.
 *
 * Player responses are FACTS, not playback. Keeping the last N facts lets the
 * resolver map a video element's duration (the only trustworthy in-page signal)
 * back to a track, even when prefetches for other videos arrived in between.
 *
 * Each fact keeps its own `playabilityStatus` beside the track it describes, so
 * a prefetch for another queue entry cannot be read as the current track's
 * status.
 */

import type { PlayabilityStatus, Track } from "../types";

export const RECENT_TRACKS_CAPACITY = 10;
/** Duration matches within one second resolve a fresh start. */
export const TRACK_DURATION_TOLERANCE_SECONDS = 1;

/** One observed player response: the track and the status that came with it. */
export interface RecentTrackFact {
  readonly track: Track;
  readonly playability: PlayabilityStatus | null;
}

export interface RecentTracks {
  /** Records/refreshes a fact. Oldest entries beyond capacity are evicted. */
  record: (fact: RecentTrackFact) => void;
  get: (videoId: string) => RecentTrackFact | undefined;
  /** Oldest first; the last entry is the most recently observed. */
  all: () => readonly RecentTrackFact[];
  /** Facts whose duration is within `toleranceSeconds` of `duration`. */
  matchDuration: (
    duration: number,
    toleranceSeconds?: number
  ) => readonly RecentTrackFact[];
  size: () => number;
}

export const createRecentTracks = (
  capacity: number = RECENT_TRACKS_CAPACITY
): RecentTracks => {
  const facts = new Map<string, RecentTrackFact>();

  const record = (fact: RecentTrackFact): void => {
    // Re-insert so the map's insertion order stays "oldest observed first".
    facts.delete(fact.track.videoId);
    facts.set(fact.track.videoId, fact);
    while (facts.size > capacity) {
      const oldest = facts.keys().next();
      if (oldest.done === true) {
        break;
      }
      facts.delete(oldest.value);
    }
  };

  const get = (videoId: string): RecentTrackFact | undefined =>
    facts.get(videoId);

  const all = (): readonly RecentTrackFact[] => [...facts.values()];

  const matchDuration = (
    duration: number,
    toleranceSeconds: number = TRACK_DURATION_TOLERANCE_SECONDS
  ): readonly RecentTrackFact[] => {
    if (!Number.isFinite(duration) || duration <= 0) {
      return [];
    }
    return all().filter(
      (fact) =>
        fact.track.lengthSeconds > 0 &&
        Math.abs(fact.track.lengthSeconds - duration) <= toleranceSeconds
    );
  };

  const size = (): number => facts.size;

  return { record, get, all, matchDuration, size };
};
