import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  ignorePatterns: [
    ...ultracite.ignorePatterns,
    // Agent skill/reference docs are vendored guidance, not repo source.
    ".agents/**",
  ],
  // Ultracite joins markdown/yaml prose ("never"); this repo hand-wraps its
  // docs, so preserve the authored wrapping.
  proseWrap: "preserve",
});
