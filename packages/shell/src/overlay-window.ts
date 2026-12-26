/**
 * The argv marker that identifies an overlay window's renderer.
 *
 * Overlay windows share the music window's preload — that is how a panel reaches
 * main at all — so the preload needs a way to tell the two apart. `process.argv`
 * is the seam Electron provides for exactly this: a window passes
 * `additionalArguments` and the sandboxed preload reads it back.
 */
export const OVERLAY_WINDOW_ARGUMENT = "--lounge-overlay=1";
