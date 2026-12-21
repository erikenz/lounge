/**
 * Tiny reactive store: custom subscribe/emit over immutable typed snapshots.
 *
 * Deliberately no external state library. There is exactly ONE writer in
 * production — the integration core — and `update` is the seam it writes
 * through. Snapshots are replaced, never mutated, so subscribers can diff by
 * reference.
 */

import { isRecord } from "../json";
import type { LoungeState } from "../types";

export type StateListener = (state: LoungeState) => void;

export interface LoungeStore {
  get: () => LoungeState;
  subscribe: (listener: StateListener) => () => void;
  /** Writer seam. No-op (and no notification) when nothing actually changes. */
  update: (patch: Partial<LoungeState>) => void;
}

export const createInitialState = (): LoungeState => ({
  track: null,
  playability: null,
  playback: { paused: true, currentTime: 0, duration: 0, volume: 1 },
  queue: [],
  lyrics: null,
  videoHookHealth: { hooked: false, lastEventAt: null },
});

/**
 * Compares snapshot slices. One level of plain-object comparison is enough for
 * this shape (playback / videoHookHealth are flat) and keeps timeupdate-driven
 * updates from notifying when nothing moved.
 */
const valuesEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }
  if (!isRecord(left) || !isRecord(right)) {
    return false;
  }
  const leftEntries = Object.entries(left);
  const rightEntries = Object.entries(right);
  if (leftEntries.length !== rightEntries.length) {
    return false;
  }
  return leftEntries.every(([key, value]) => Object.is(value, right[key]));
};

export const createLoungeStore = (
  initial: LoungeState = createInitialState()
): LoungeStore => {
  let state = initial;
  const listeners = new Set<StateListener>();

  const get = (): LoungeState => state;

  const subscribe = (listener: StateListener): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const update = (patch: Partial<LoungeState>): void => {
    const changed = Object.entries(patch).some(
      ([key, value]) => !valuesEqual(state[key as keyof LoungeState], value)
    );
    if (!changed) {
      return;
    }
    state = { ...state, ...patch };
    // Deliver the snapshot this update committed, even when an earlier
    // listener re-enters `update()`: a reentrant write commits immediately for
    // `get()` and starts its own notification pass, while this pass keeps
    // delivering the snapshot that triggered it so later listeners never skip
    // the intermediate state.
    const delivered = state;
    for (const listener of new Set(listeners)) {
      try {
        listener(delivered);
      } catch (error) {
        // The snapshot is already committed, so the loop continues: one broken
        // subscriber must never starve the others of state.
        console.error("[core] state listener failed", { error });
      }
    }
  };

  return { get, subscribe, update };
};
