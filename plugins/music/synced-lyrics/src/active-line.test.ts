import { describe, expect, it } from "vitest";

import { computeActiveLineIndex } from "./active-line";

const starts = [0, 5000, 12_500, 30_000];

describe("computeActiveLineIndex", () => {
  it("reports nothing before the first line", () => {
    expect(computeActiveLineIndex([10_000, 20_000], 0)).toBe(-1);
    expect(computeActiveLineIndex([10_000, 20_000], 9999)).toBe(-1);
  });

  it("highlights the line whose start time has passed, not the next one", () => {
    expect(computeActiveLineIndex(starts, 0)).toBe(0);
    expect(computeActiveLineIndex(starts, 5000)).toBe(1);
    expect(computeActiveLineIndex(starts, 12_499)).toBe(1);
    expect(computeActiveLineIndex(starts, 12_500)).toBe(2);
    expect(computeActiveLineIndex(starts, 29_999)).toBe(2);
    expect(computeActiveLineIndex(starts, 30_000)).toBe(3);
  });

  it("keeps the last line highlighted until the track ends", () => {
    expect(computeActiveLineIndex(starts, 3_600_000)).toBe(3);
  });

  it("is -1 for an empty lyric or a non-finite playhead", () => {
    expect(computeActiveLineIndex([], 12_000)).toBe(-1);
    expect(computeActiveLineIndex(starts, Number.NaN)).toBe(-1);
    expect(computeActiveLineIndex(starts, Number.NEGATIVE_INFINITY)).toBe(-1);
  });

  it("resolves duplicates to the last line with that start time", () => {
    expect(computeActiveLineIndex([1000, 1000, 1000], 1000)).toBe(2);
  });

  it("finds the only line of a one-line lyric", () => {
    expect(computeActiveLineIndex([0], 0)).toBe(0);
    expect(computeActiveLineIndex([4000], 1000)).toBe(-1);
  });
});
