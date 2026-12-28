import { defineConfig } from "electron-vite";

/**
 * Bundler: rolldown through electron-vite 6 (Vite 8), same build policy as
 * Lounge Music.
 *
 * The watch window loads https://www.youtube.com directly, so no renderer
 * bundle is ever injected into it; the only local renderer entry is the debug
 * state overlay (`out/renderer/debug/index.html`). Page plugins are injected by
 * the preload and plugins; the settings dialog is built separately as a
 * self-contained page-world bundles by its `vite.*.config.mts` files
 * (`out/page/settings.js`) and injected by main.
 *
 * The main bundle is deliberately not minified: plugin page scripts are
 * serialised with `Function.prototype.toString`, so module-scope names their
 * bodies depend on must survive bundling.
 */
export default defineConfig({
  main: {
    build: {
      target: "node24",
      minify: false,
      // Workspace packages are source-only TypeScript packages with extensionless
      // imports; they must be bundled rather than left external for Node ESM.
      externalizeDeps: {
        exclude: [
          "@lounge/core",
          "@lounge/i18n",
          "@lounge/innertube",
          "@lounge/ipc",
          "@lounge/shell",
          "@lounge/store",
          "@lounge/ui",
          "@lounge/plugin-kit",
          "@lounge/plugin-debloat",
          "@lounge/plugin-dim-viewed",
          "@lounge/plugin-disable-autoplay",
          "@lounge/plugin-gestures",
          "@lounge/plugin-shortcuts",
          "@lounge/plugin-watch-later",
          "@lounge/plugin-sponsorblock",
          "@lounge/plugin-together",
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
      minify: true,
      // A sandboxed preload can only load what is bundled into it: bundle every
      // dependency (including zod) and emit one standalone CJS file (no shared
      // chunks), with only Electron and Node builtins external.
      isolatedEntries: true,
      externalizeDeps: false,
      rolldownOptions: {
        external: ["electron", /^node:/u],
        output: { format: "cjs" },
      },
    },
  },
  renderer: {
    build: {
      rolldownOptions: {
        input: {
          debug: "debug/index.html",
        },
      },
    },
  },
});
