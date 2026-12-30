import { describe, expect, it } from "vitest";

import {
  clampBoundsToWorkArea,
  clampWindowOptionsToWorkArea,
} from "./window-bounds";

const WORK_AREA = { height: 720, width: 1280, x: 0, y: 0 };

describe(clampBoundsToWorkArea, () => {
  it("keeps a window already inside the work area unchanged", () => {
    expect(
      clampBoundsToWorkArea(
        { height: 400, width: 600, x: 100, y: 80 },
        WORK_AREA
      )
    ).toStrictEqual({ height: 400, width: 600, x: 100, y: 80 });
  });

  it("moves an off-screen window back inside the work area", () => {
    expect(
      clampBoundsToWorkArea(
        { height: 400, width: 600, x: 5000, y: 5000 },
        WORK_AREA
      )
    ).toStrictEqual({ height: 400, width: 600, x: 680, y: 320 });
  });

  it("keeps negative coordinates that fit an offset work area", () => {
    const leftDisplay = { height: 720, width: 1280, x: -1280, y: 0 };

    expect(
      clampBoundsToWorkArea(
        { height: 400, width: 600, x: -1000, y: 80 },
        leftDisplay
      )
    ).toStrictEqual({ height: 400, width: 600, x: -1000, y: 80 });
  });

  it("shrinks a window larger than the work area before clamping position", () => {
    expect(
      clampBoundsToWorkArea(
        { height: 1000, width: 1600, x: 200, y: -50 },
        WORK_AREA
      )
    ).toStrictEqual({ height: 720, width: 1280, x: 0, y: 0 });
  });
});

describe(clampWindowOptionsToWorkArea, () => {
  it("keeps the OS-chosen position when none was saved", () => {
    expect(
      clampWindowOptionsToWorkArea({ height: 1000, width: 1600 }, WORK_AREA)
    ).toStrictEqual({ height: 720, width: 1280 });
  });

  it("clamps saved coordinates into the work area", () => {
    expect(
      clampWindowOptionsToWorkArea(
        { height: 400, width: 600, x: 5000, y: 5000 },
        WORK_AREA
      )
    ).toStrictEqual({ height: 400, width: 600, x: 680, y: 320 });
  });
});
