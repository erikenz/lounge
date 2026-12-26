import { defineConfig } from "@playwright/test";

/**
 * Synced-lyrics E2E only: a real, signed-in YouTube Music run against the
 * built app. Unit tests live under `src/` (Vitest); this runner owns
 * `e2e/*.e2e.ts` so the two never collect each other's specs.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: process.env.CI === "true",
  retries: 0,
  timeout: 180_000,
  reporter: [["list", { printSteps: true }]],
  outputDir: "test-results",
});
