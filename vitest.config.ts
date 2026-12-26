import { defineConfig } from "vitest/config";

/**
 * Root vitest config.
 *
 * Workspace packages (apps/*, packages/*, plugins/<group>/<id>, tools/*, e2e) provide their
 * own vitest config and `test` script; Turborepo runs those per package. This
 * root config only exists so the repo has one place to run the whole suite and
 * so an empty tree (no packages yet) still exits 0.
 */
export default defineConfig({
  test: {
    passWithNoTests: true,
    include: ["**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    exclude: ["**/node_modules/**", "**/dist/**", "**/out/**", "**/.turbo/**"],
  },
});
