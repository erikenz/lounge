import { defineConfig } from "electron-vite";

/**
 * Bundler: rolldown. electron-vite 6 runs on Vite 8, which is rolldown-based,
 * and drives the main/preload builds through `build.rolldownOptions` — rolldown
 * is the active bundler with no opt-in flag.
 *
 * Renderer: scoped to the local pages only. The music window loads
 * https://music.youtube.com directly, so no renderer bundle is ever injected
 * into it; the local entries are `src/renderer/debug/index.html` (opened when
 * `LOUNGE_DEBUG_STATE=1` is set) and `src/renderer/settings/index.html` (opened
 * by Ctrl+, or `LOUNGE_SETTINGS=1`). Their output lands at
 * `out/renderer/{debug,settings}/index.html`, next to `out/main` and
 * `out/preload`. The update toast is not a renderer entry: it is a DOM component
 * the preload builds into the music page (`src/preload/update-toast.ts`).
 */
export default defineConfig({
  main: {
    build: {
      // electron-vite 6 has no Electron 45 entry in its node-target table and
      // would fall back to a needlessly old target.
      target: "node24",
      // Minify the production main bundle (issue #74): the app ships a
      // self-contained bundle read and parsed once per process, so the raw
      // source is pure overhead at launch. Does not touch externals.
      minify: true,
      // Bundle workspace packages (@lounge/*) into the main bundle: they are
      // source-only TS packages whose extensionless relative imports are
      // invalid in real Node ESM. Only Electron and Node builtins stay
      // external.
      externalizeDeps: {
        exclude: [
          "@lounge/core",
          "@lounge/ipc",
          "@lounge/store",
          "@lounge/plugin-kit",
          "@lounge/plugin-precise-volume",
          "@lounge/plugin-skip-clipboard",
          "@lounge/plugin-channel-defaults",
          "@lounge/plugin-volume-step",
          "@lounge/plugin-shortcuts",
          "@lounge/plugin-adblocker",
          "@lounge/plugin-picture-in-picture",
          "@lounge/plugin-playback-speed",
          "@lounge/plugin-synced-lyrics",
          "@lounge/plugin-vim-mode",
          "@lounge/plugin-notifications",
          "@lounge/plugin-sleep-timer",
        ],
      },
      rolldownOptions: {
        external: ["electron", /^node:/u],
      },
    },
  },
  preload: {
    build: {
      target: "node24",
      // Same minification as main (issue #74). Safe for the sandboxed preload:
      // the output stays CommonJS, and member/method names are not mangled, so
      // the D-Bus and Electron surfaces stay intact.
      minify: true,
      // Same external policy as main: bundle @lounge/*, externalize only
      // Electron and Node builtins.
      externalizeDeps: {
        exclude: [
          "@lounge/core",
          "@lounge/ipc",
          "@lounge/store",
          "@lounge/plugin-kit",
        ],
      },
      // Sandboxed preload scripts must be CommonJS: Electron cannot load an ESM
      // preload into a sandboxed renderer.
      rolldownOptions: {
        external: ["electron", /^node:/u],
        output: { format: "cjs" },
      },
    },
  },
  renderer: {
    // Default root; the entry below is resolved against it.
    build: {
      rolldownOptions: {
        input: {
          debug: "debug/index.html",
          settings: "settings/index.html",
        },
      },
    },
  },
});
