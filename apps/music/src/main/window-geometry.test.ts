import { describe, expect, it } from "vitest";

import {
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  MIN_HEIGHT,
  MIN_WIDTH,
  windowOptionsFrom,
} from "./window-geometry";

describe(windowOptionsFrom, () => {
  it("uses the default size when nothing has been saved", () => {
    expect(windowOptionsFrom({})).toStrictEqual({
      height: DEFAULT_HEIGHT,
      width: DEFAULT_WIDTH,
    });
  });

  it("keeps a half-screen tiled width instead of raising it to a larger floor", () => {
    expect(windowOptionsFrom({ height: 718, width: 661 })).toStrictEqual({
      height: 718,
      width: 661,
    });
  });

  it("clamps saved dimensions below the minimum", () => {
    expect(windowOptionsFrom({ height: 100, width: 100 })).toStrictEqual({
      height: MIN_HEIGHT,
      width: MIN_WIDTH,
    });
  });

  it("restores saved coordinates only when both are integers", () => {
    expect(
      windowOptionsFrom({ height: 718, width: 661, x: 0, y: 0 })
    ).toStrictEqual({ height: 718, width: 661, x: 0, y: 0 });
    expect(windowOptionsFrom({ width: 661, x: 0 })).toStrictEqual({
      height: DEFAULT_HEIGHT,
      width: 661,
    });
    expect(windowOptionsFrom({ width: 661, x: 0.5, y: 10 })).toStrictEqual({
      height: DEFAULT_HEIGHT,
      width: 661,
    });
  });
});
