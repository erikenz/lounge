/**
 * Where the preload bundles live at runtime.
 *
 * The music window and the debug overlay load the full preload; plugin
 * overlays load the smaller bridge-only preload so no page UI or settings
 * dialog startup is dragged into a sandboxed `data:` document.
 */
import path from "node:path";

// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
export const PRELOAD_PATH = path.join(__dirname, "../preload/index.js");
/**
 * Overlay panels get only the bridge, never the music page's UI runtime.
 * Kept in its own output directory because electron-vite empties `out/preload`
 * on every rebuild, including during dev.
 */
export const OVERLAY_PRELOAD_PATH = path.join(
  // oxlint-disable-next-line unicorn/prefer-module -- electron-vite main bundle is CommonJS; __dirname is the runtime global.
  __dirname,
  "../overlay/overlay.js"
);
