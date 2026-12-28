/**
 * Playback clock helpers shared by the main-process session.
 *
 * Hosts broadcast a position plus the local receipt time; guests extrapolate
 * from when they received it, adding an estimated one-way latency. That avoids
 * comparing wall clocks between machines, which may differ by minutes.
 */
export interface TickClock {
  readonly paused: boolean;
  readonly position: number;
  readonly receivedAt: number;
}

/** How far a guest position may drift before it is corrected by a seek. */
export const PLAYING_DRIFT_SECONDS = 0.8;
/** Paused positions are exact, so a much smaller tolerance is enough. */
export const PAUSED_DRIFT_SECONDS = 0.3;

/** Position (seconds) the room expects at `nowMs` on the local clock. */
export const expectedPosition = (
  clock: TickClock,
  nowMs: number,
  latencyMs = 0
): number => {
  if (clock.paused) {
    return Math.max(0, clock.position);
  }
  const elapsedSeconds = Math.max(0, nowMs - clock.receivedAt) / 1000;
  return Math.max(
    0,
    clock.position + elapsedSeconds + Math.max(0, latencyMs) / 1000
  );
};

export const driftSeconds = (actual: number, expected: number): number =>
  Math.abs(actual - expected);

export const needsDriftCorrection = (
  actual: number,
  clock: TickClock,
  nowMs: number,
  latencyMs = 0
): boolean => {
  const expected = expectedPosition(clock, nowMs, latencyMs);
  const threshold = clock.paused ? PAUSED_DRIFT_SECONDS : PLAYING_DRIFT_SECONDS;
  return driftSeconds(actual, expected) > threshold;
};

/** A track is close enough to its end to treat a pause there as an ended track. */
export const isNearTrackEnd = (
  currentTime: number,
  duration: number
): boolean =>
  Number.isFinite(currentTime) &&
  Number.isFinite(duration) &&
  duration > 2 &&
  currentTime >= duration - 1.5;

/** Guards a host seek against being mistaken for natural time progression. */
export const isSeekJump = (
  currentTime: number,
  previousTime: number,
  elapsedMs: number
): boolean => {
  if (!Number.isFinite(currentTime) || !Number.isFinite(previousTime)) {
    return false;
  }
  const expected = previousTime + Math.max(0, elapsedMs) / 1000;
  return Math.abs(currentTime - expected) > 1.5;
};
