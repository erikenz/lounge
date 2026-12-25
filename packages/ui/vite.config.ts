/**
 * Bundles the design system's page runtime (`./src/page`) into one
 * self-contained classic script.
 *
 * Lib mode with a single IIFE output: the result must evaluate as a plain
 * `<script>`-able text (no `import`/`export`), because hosts embed its TEXT
 * into serialised page programs — see `./src/page` for why. Minified: the
 * text travels inside every program a plugin ships to a page.
 */
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    emptyOutDir: true,
    lib: {
      entry: "src/page.ts",
      fileName: () => "page.iife.js",
      formats: ["iife"],
      // The IIFE wrapper needs a name, but the bundle self-installs on
      // `globalThis.loungeUi` (see ./src/page), so nothing reads this one.
      name: "loungeUiBundle",
    },
    minify: true,
    outDir: "dist",
    sourcemap: false,
  },
});
