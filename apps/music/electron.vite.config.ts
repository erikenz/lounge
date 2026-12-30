import { defineConfig } from "electron-vite";

/**
 * Bundler: rolldown. electron-vite 6 runs on Vite 8, which is rolldown-based,
 * and drives the main/preload builds through `build.rolldownOptions` — rolldown
 * is the active bundler with no opt-in flag.
 *
 * Renderer: scoped to the local pages only. The music window loads
 * https://music.youtube.com directly, so no renderer bundle is ever injected
 * into it; the only local entry is `src/renderer/debug/index.html` (opened when
 * `LOUNGE_DEBUG_STATE=1` is set), whose output lands at
 * `out/renderer/debug/index.html`, next to `out/main` and `out/preload`. Neither
 * the update toast nor the settings dialog is a renderer entry: both are DOM
 * components the preload builds into the music page (`@lounge/ui/update-toast`,
 * `src/preload/settings-dialog.ts`).
 */
export default defineConfig({
  main: {
    build: {
      // electron-vite 6 has no Electron 45 entry in its node-target table and
      // would fall back to a needlessly old target.
      target: "node24",
      // NOT minified. Issue #74 minified this bundle for launch time, but the
      // plugins' page UI is serialised with `Function.prototype.toString`
      // (the synced-lyrics layer, and the @lounge/ui factories it embeds) —
      // and the minifier renames module-scope values (buildSkeleton became
      // `j_` live), so a serialised function's body referenced names that do
      // not exist in the page and the whole program threw. The plugin's own
      // serialised functions survive mangling only because they are
      // self-contained by design; the factory set closes over module values
      // and cannot be. Serialisation correctness wins over the bundle's
      // parse-once cost: a few extra MB parsed once per process against a
      // feature that dies outright.
      minify: false,
      // Bundle workspace packages (@lounge/*) into the main bundle: they are
      // source-only TS packages whose extensionless relative imports are
      // invalid in real Node ESM. Only Electron and Node builtins stay
      // external.
      externalizeDeps: {
        exclude: [
          "@lounge/core",
          "@lounge/i18n",
          "@lounge/ipc",
          "@lounge/shell",
          "@lounge/store",
          "@lounge/plugin-kit",
          "@lounge/ui",
          "@lounge/plugin-precise-volume",
          "@lounge/plugin-channel-defaults",
          "@lounge/plugin-country-charts",
          "@lounge/plugin-shortcuts",
          "@lounge/plugin-adblocker",
          "@lounge/plugin-picture-in-picture",
          "@lounge/plugin-playback-speed",
          "@lounge/plugin-synced-lyrics",
          "@lounge/plugin-together",
          "@lounge/plugin-vim-mode",
          "@lounge/plugin-notifications",
          "@lounge/plugin-sleep-timer",
          "@lounge/plugin-video-toggle",
          "@lounge/plugin-disliked-filter",
          "@lounge/plugin-duplicate-finder",
          "@lounge/plugin-stats-for-nerds",
          "@lounge/innertube",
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
      // Electron and Node builtins. A sandboxed preload can only load what is
      // bundled into it — a workspace package left external is exactly the
      // `module not found` that kills the whole script.
      externalizeDeps: {
        exclude: [
          "@lounge/core",
          "@lounge/i18n",
          "@lounge/ipc",
          "@lounge/shell",
          "@lounge/store",
          "@lounge/plugin-kit",
          "@lounge/ui",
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
        },
      },
    },
  },
});
