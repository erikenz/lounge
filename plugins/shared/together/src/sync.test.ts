import { describe, expect, it } from "vitest";

import {
  driftSeconds,
  expectedPosition,
  isNearTrackEnd,
  isSeekJump,
  needsDriftCorrection,
  PAUSED_DRIFT_SECONDS,
  PLAYING_DRIFT_SECONDS,
} from "./sync";

describe("playback sync math", () => {
  it("extrapolates playing positions and fixes paused ones", () => {
    const playing = { paused: false, position: 10, receivedAt: 1000 };

    expect(expectedPosition(playing, 3000, 100)).toBeCloseTo(12.1, 5);

    const paused = { paused: true, position: 10, receivedAt: 1000 };

    expect(expectedPosition(paused, 9000, 500)).toBe(10);
  });

  it("applies different drift tolerances for playing and paused", () => {
    const clock = { paused: false, position: 10, receivedAt: 0 };

    expect(driftSeconds(10.5, 10)).toBeCloseTo(0.5, 5);
    expect(
      needsDriftCorrection(10 + PLAYING_DRIFT_SECONDS - 0.01, clock, 0)
    ).toBe(false);
    expect(
      needsDriftCorrection(10 + PLAYING_DRIFT_SECONDS + 0.01, clock, 0)
    ).toBe(true);

    const paused = { paused: true, position: 10, receivedAt: 0 };

    expect(
      needsDriftCorrection(10 + PAUSED_DRIFT_SECONDS + 0.01, paused, 0)
    ).toBe(true);
  });

  it("detects end-of-track pauses and manual seek jumps", () => {
    expect(isNearTrackEnd(119, 120)).toBe(true);
    expect(isNearTrackEnd(60, 120)).toBe(false);
    expect(isNearTrackEnd(0, 0)).toBe(false);
    expect(isSeekJump(40, 10, 1000)).toBe(true);
    expect(isSeekJump(11, 10, 1000)).toBe(false);
    expect(isSeekJump(Number.NaN, 10, 1000)).toBe(false);
  });
});
