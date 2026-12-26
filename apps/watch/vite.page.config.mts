import path from "node:path";

import { defineConfig } from "vite";

/**
 * Builds the Lounge page UI runtime as one self-contained IIFE into
 * `out/page/ui.js`. Main injects it into the watch page's main world before
 * the settings dialog or any plugin page script runs.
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
      entry: path.resolve(root, "src/page-world/ui-entry.ts"),
      formats: ["iife"],
      name: "LoungeWatchUi",
      fileName: () => "ui.js",
    },
  },
});
