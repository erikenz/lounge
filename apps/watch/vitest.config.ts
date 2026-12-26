import { defineConfig } from "vitest/config";

/**
 * App-level tests cover the pure modules only (event mapping, snapshot
 * adaptation, fixture redaction); Electron glue is kept thin enough that it does
 * not need a DOM or a browser process.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
