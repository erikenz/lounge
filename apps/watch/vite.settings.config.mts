import path from "node:path";

import { defineConfig } from "vite";

/**
 * Builds the page-world settings dialog as one self-contained IIFE.
 *
 * It is deliberately separate from the Electron renderer build: the watch
 * window loads YouTube, so this script is injected into the page's main world
 * with `webContents.executeJavaScript` and must not rely on module loading,
 * Electron globals, or Node APIs. `out/page/settings.js` is read by
 * `src/main/settings-page.ts`.
 */
const root = import.meta.dirname;

export default defineConfig({
  build: {
    outDir: path.resolve(root, "out/page"),
    emptyOutDir: false,
    target: "es2022",
    minify: true,
    reportCompressedSize: false,
    lib: {
      entry: path.resolve(root, "src/page-world/settings-entry.ts"),
      formats: ["iife"],
      name: "LoungeWatchSettings",
      fileName: () => "settings.js",
    },
  },
});
