import { describe, expect, it } from "vitest";

import { clampLevel, roundLevel } from "./volume";

describe("clampLevel", () => {
  it("keeps levels inside 0..1", () => {
    expect(clampLevel(0.25)).toBe(0.25);
    expect(clampLevel(1.4)).toBe(1);
    expect(clampLevel(-3)).toBe(0);
  });

  it("treats unusable numbers as silence", () => {
    expect(clampLevel(Number.NaN)).toBe(0);
    expect(clampLevel(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("roundLevel", () => {
  it("rounds to the panel's two decimals", () => {
    expect(roundLevel(0.1234)).toBe(0.12);
    expect(roundLevel(0.6789)).toBe(0.68);
  });

  it("clamps before rounding", () => {
    expect(roundLevel(2)).toBe(1);
  });
});
