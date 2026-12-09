import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";

// Type-aware rules are backed by tsgolint (typescript-go); the tsgo compiler
// is already a devDependency. No --type-check: `tsgo --noEmit` runs separately.
const typeAwareError = {
  "typescript/no-floating-promises": "error",
  "typescript/await-thenable": "error",
  "typescript/no-misused-promises": "error",
  "typescript/no-implied-eval": "error",
  "typescript/no-base-to-string": "error",
  "typescript/no-redundant-type-constituents": "error",
  "typescript/switch-exhaustiveness-check": "error",
  "typescript/no-unnecessary-type-conversion": "error",
  "typescript/prefer-nullish-coalescing": "error",
  "typescript/no-unnecessary-boolean-literal-compare": "error",
  "typescript/no-unnecessary-type-assertion": "error",
  "typescript/no-unnecessary-type-arguments": "error",
  "typescript/no-unnecessary-type-parameters": "error",
  "typescript/no-unsafe-assignment": "error",
  "typescript/no-unsafe-call": "error",
  "typescript/no-unsafe-member-access": "error",
  "typescript/no-unsafe-class-instance-assignment": "error",
} as const;

// Style-flavored rules whose fixes are large mechanical rewrites; visible as
// warnings until triaged, never blocking the gate.
const typeAwareWarn = {
  "typescript/strict-void-return": "warn",
  "typescript/promise-function-async": "warn",
  "typescript/no-confusing-void-expression": "warn",
  "typescript/dot-notation": "warn",
  "typescript/strict-boolean-expressions": "warn",
  "typescript/consistent-return": "warn",
  "typescript/no-unsafe-type-assertion": "warn",
} as const;

export default defineConfig({
  env: core.env,
  extends: [core],
  ignorePatterns: core.ignorePatterns,
  options: {
    typeAware: true,
  },
  // JS plugins run through oxlint's ESLint-v9-compatible runtime (alpha).
  // anti-slop rejects low-evidence patterns: chained casts, `unknown`
  // passthroughs, filter+map chains.
  jsPlugins: [
    { name: "anti-slop", specifier: "@aranlucas/oxlint-plugin-anti-slop" },
  ],
  rules: {
    ...typeAwareError,
    ...typeAwareWarn,
    // Anti-slop is enforced: each finding was either given a real type or
    // carries a scoped disable naming why `unknown` is the deliberate contract
    // (the untrusted-payload parser boundary, the deep-find internals, a
    // hand-built test double).
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-widen-then-assert": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
  },
});
