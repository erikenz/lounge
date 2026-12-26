/**
 * Local watch-progress tracking, from the app's own state store.
 *
 * The Watchdeck plugin scraped the page's player for a high-water mark; in
 * Lounge the integration core already reports `track.videoId` and the standard
 * `<video>` playback updates through the state store, so this follows that
 * instead. Every `intervalMs` while playing (and once when pausing, switching
 * tracks, or unloading) the current position is handed to the mirror's local
 * progress table. The DB merges that with YouTube's own resume percentage.
 */
import type { LoungeState, LoungeStore } from "@lounge/core";

import type { WatchLaterProgressReport } from "../types";

export interface ProgressTrackerOptions {
  readonly intervalMs?: number;
  readonly now?: () => number;
}

export interface ProgressTracker {
  readonly flush: () => void;
  readonly observe: (state: LoungeState) => void;
}

interface Position {
  readonly currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly videoId: string;
}

export const createProgressTracker = (
  record: (report: WatchLaterProgressReport) => void,
  options: ProgressTrackerOptions = {}
): ProgressTracker => {
  const intervalMs = options.intervalMs ?? 5000;
  const clock = options.now ?? Date.now;
  let current: Position | null = null;
  let lastEmittedAt = 0;

  const emit = (): void => {
    if (current === null) {
      return;
    }
    const { currentTime, duration, videoId } = current;
    if (!(duration > 0) || !(currentTime > 0)) {
      return;
    }
    record({
      durationSeconds: duration,
      positionSeconds: currentTime,
      videoId,
    });
  };

  return {
    flush: () => {
      emit();
      current = null;
      lastEmittedAt = 0;
    },
    observe: (state) => {
      const previous = current;
      const videoId = state.track?.videoId;
      if (videoId === undefined) {
        current = null;
        return;
      }
      if (previous !== null && previous.videoId !== videoId) {
        emit();
        lastEmittedAt = 0;
      }
      const { currentTime, duration, paused } = state.playback;
      current = { currentTime, duration, paused, videoId };
      const now = clock();
      if (!paused) {
        if (now - lastEmittedAt >= intervalMs) {
          emit();
          lastEmittedAt = now;
        }
        return;
      }
      if (previous !== null && !previous.paused) {
        // Pausing is the last position a seek-less playback will report before
        // the user leaves; record it even inside the periodic window.
        emit();
      }
    },
  };
};

/** Subscribes a tracker to the live store; returns the disposer. */
export const attachProgressTracker = (
  stateStore: LoungeStore,
  record: (report: WatchLaterProgressReport) => void,
  options: ProgressTrackerOptions = {}
): (() => void) => {
  const tracker = createProgressTracker(record, options);
  tracker.observe(stateStore.get());
  const unsubscribe = stateStore.subscribe((state) => {
    tracker.observe(state);
  });
  return () => {
    unsubscribe();
    tracker.flush();
  };
};
