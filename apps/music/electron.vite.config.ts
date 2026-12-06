import { defineConfig } from "electron-vite";

/**
 * Bundler: rolldown. electron-vite 6 runs on Vite 8, which is rolldown-based,
 * and drives the main/preload builds through `build.rolldownOptions` — rolldown
 * is the active bundler with no opt-in flag.
 *
 * Renderer: intentionally not configured. The window loads
 * https://music.youtube.com directly, so there is no local renderer entry;
 * electron-vite skips that phase and emits only out/main and out/preload.
 */
export default defineConfig({
  main: {
    build: {
      // electron-vite 6 has no Electron 45 entry in its node-target table and
      // would fall back to a needlessly old target.
      target: "node24",
    },
  },
  preload: {
    build: {
      target: "node24",
      // Sandboxed preload scripts must be CommonJS: Electron cannot load an ESM
      // preload into a sandboxed renderer.
      rolldownOptions: {
        output: { format: "cjs" },
      },
    },
  },
});
