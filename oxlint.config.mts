import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";

export default defineConfig({
  env: core.env,
  extends: [core],
  ignorePatterns: core.ignorePatterns,
  // JS plugins run through oxlint's ESLint-v9-compatible runtime (alpha).
  // anti-slop rejects low-evidence patterns: chained casts, `unknown`
  // passthroughs, filter+map chains.
  jsPlugins: [
    { name: "anti-slop", specifier: "@aranlucas/oxlint-plugin-anti-slop" },
  ],
  rules: {
    // Start at warn: the ruleset is opinionated (no-unsafe-dictionary-type
    // flags the unknown dictionaries at the untrusted-payload parser boundary,
    // where unknown is deliberate). Tighten to error per rule as findings land.
    "anti-slop/no-chained-type-assertions": "warn",
    "anti-slop/no-widen-then-assert": "warn",
    "anti-slop/no-unsafe-dictionary-type": "warn",
  },
});
