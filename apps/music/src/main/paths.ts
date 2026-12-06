/**
 * Where the preload bundle lives at runtime.
 *
 * One file serves every window the app opens: the music window, the optional
 * debug overlay and each plugin overlay. The preload itself decides, from its own
 * URL and its argv, how much of the API to activate in each of them.
 */
import path from "node:path";

// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
export const PRELOAD_PATH = path.join(__dirname, "../preload/index.js");
