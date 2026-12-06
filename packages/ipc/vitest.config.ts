import { defineConfig } from "vitest/config";

/**
 * Package vitest config. Turborepo runs `vitest run` per package, so this only
 * needs to bound the test roots to this package's sources.
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
