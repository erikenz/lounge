import path from "node:path";

import { defineConfig } from "vite";

/**
 * Builds the bridge-only overlay preload as one standalone CommonJS file.
 *
 * The sandboxed `data:` overlay windows cannot load sibling chunk files, so
 * this entry is built separately from the main music preload and inlined into
 * `out/overlay/overlay.js`. It deliberately sits beside electron-vite's
 * `out/preload` directory because electron-vite empties `out/preload` on every
 * dev rebuild, which would delete the overlay preload out from under the panel.
 */
const root = import.meta.dirname;

export default defineConfig({
  build: {
    emptyOutDir: false,
    lib: {
      entry: path.resolve(root, "src/preload/overlay.ts"),
      fileName: () => "overlay.js",
      formats: ["cjs"],
    },
    minify: true,
    outDir: path.resolve(root, "out/overlay"),
    rolldownOptions: {
      external: ["electron", /^node:/u],
    },
    target: "node24",
  },
});
