/**
 * Work-area clamping for BrowserWindow bounds.
 *
 * Saved geometry, overlay default positions and multi-monitor changes can all
 * put a window partly or wholly outside the displays that exist right now
 * (Windows display scaling shrinks the DIP work area, macOS laptops are
 * narrower than the 1920px layout plugin default positions assume, and a saved
 * monitor may simply be gone). The Electron `screen` API supplies the work
 * area; this module keeps the arithmetic pure and testable.
 */
export interface WindowBounds {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface WorkArea {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

const clamp = (value: number, minimum: number, maximum: number): number =>
  Math.min(Math.max(value, minimum), Math.max(minimum, maximum));

/** Clamps a full rectangle into one work area, shrinking it when it is larger. */
export const clampBoundsToWorkArea = (
  bounds: WindowBounds,
  workArea: WorkArea
): WindowBounds => {
  const width = Math.min(bounds.width, workArea.width);
  const height = Math.min(bounds.height, workArea.height);
  return {
    height,
    width,
    x: clamp(bounds.x, workArea.x, workArea.x + workArea.width - width),
    y: clamp(bounds.y, workArea.y, workArea.y + workArea.height - height),
  };
};

/**
 * Clamps a partial window-options rectangle. A window with no saved position
 * keeps letting the OS place it; only its size is clamped to the work area.
 */
export const clampWindowOptionsToWorkArea = (
  options: {
    readonly height: number;
    readonly width: number;
    readonly x?: number | undefined;
    readonly y?: number | undefined;
  },
  workArea: WorkArea
): {
  readonly height: number;
  readonly width: number;
  readonly x?: number;
  readonly y?: number;
} => {
  const width = Math.min(options.width, workArea.width);
  const height = Math.min(options.height, workArea.height);
  if (options.x === undefined || options.y === undefined) {
    return { height, width };
  }
  return clampBoundsToWorkArea(
    { height, width, x: options.x, y: options.y },
    workArea
  );
};
