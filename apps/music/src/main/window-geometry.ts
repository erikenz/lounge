import type { WindowState } from "@lounge/store";
import type { BrowserWindowConstructorOptions } from "electron";

/** First-launch window size before any geometry has been saved. */
export const DEFAULT_WIDTH = 1280;
export const DEFAULT_HEIGHT = 800;

/**
 * Smallest window size the app asks for.
 *
 * Tiling compositors (Hyprland's default `misc:size_limits_tiled = false`,
 * Sway, niri) ignore a client's minimum-size hint and allocate the tile
 * anyway. Electron then keeps laying the page out at this minimum while the
 * compositor crops the overflow, so the floor has to sit below a half-screen
 * tile on common displays (~660 DIP on a 1360px screen, ~480 on a 2x 1920
 * panel). 400x360 leaves room for those tiles and for the settings dialog.
 */
export const MIN_WIDTH = 400;
export const MIN_HEIGHT = 360;

/**
 * Turns saved window geometry into BrowserWindow bounds, clamping dimensions
 * to the app's minimum so an old or corrupted entry cannot reopen smaller than
 * the supported floor. Coordinates are kept only as a valid pair.
 */
export const windowOptionsFrom = (
  state: WindowState
): Pick<BrowserWindowConstructorOptions, "height" | "width" | "x" | "y"> => {
  const width = Math.max(MIN_WIDTH, state.width ?? DEFAULT_WIDTH);
  const height = Math.max(MIN_HEIGHT, state.height ?? DEFAULT_HEIGHT);
  if (
    Number.isInteger(state.x) &&
    Number.isInteger(state.y) &&
    state.x !== undefined &&
    state.y !== undefined
  ) {
    return { height, width, x: state.x, y: state.y };
  }
  return { height, width };
};
