import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import vitest from "ultracite/oxlint/vitest";

// Architecture boundaries are enforced by `no-restricted-imports` in the
// overrides below. The workspace package list is explicit because oxlint's
// Rust regex engine has no lookahead; add new plugin slugs here when a plugin
// package is added.
const musicPluginSlugs = [
  "adblocker",
  "channel-defaults",
  "notifications",
  "picture-in-picture",
  "playback-speed",
  "precise-volume",
  "skip-clipboard",
  "sleep-timer",
  "synced-lyrics",
  "vim-mode",
  "volume-step",
];
const watchPluginSlugs = [
  "debloat",
  "dim-viewed",
  "disable-autoplay",
  "gestures",
  "sponsorblock",
  "watch-later",
];
const pluginSlugs = [...musicPluginSlugs, ...watchPluginSlugs, "shortcuts"];
const pluginImportPattern = `^@lounge/plugin-(${pluginSlugs.join("|")})(/|$)`;
const musicPluginImportPattern = `^@lounge/plugin-(${musicPluginSlugs.join("|")})(/|$)`;
const watchPluginImportPattern = `^@lounge/plugin-(${watchPluginSlugs.join("|")})(/|$)`;
const appImportPattern = "^(lounge-music|lounge-watch)(/|$)";
const sourcePathEscapePattern = "(^|/)(apps|plugins|tools)/";
const testExcludeFiles = [
  "**/*.test.ts",
  "**/*.test-d.ts",
  "**/*.spec.ts",
  "**/*.spec-d.ts",
  "**/__tests__/**",
  "**/test-support/**",
];
const restrictedImports = (
  message: string,
  patterns: { readonly group?: string[]; readonly regex?: string }[]
) => ({
  patterns: patterns.map((pattern) => ({ ...pattern, message })),
});

// Type-aware rules are backed by tsgolint (typescript-go); the tsgo compiler
// is already a devDependency. No --type-check: `tsgo --noEmit` runs separately.
// Every enforced rule is an error: warnings do not fail `ultracite check`, so
// a rule left at "warn" is decorative.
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
  // Style-flavored rules burned down from warn; the remaining backlog was
  // mechanical (braces/notation/explicit conditions) and stays enforced.
  "typescript/consistent-return": "error",
  "typescript/dot-notation": "error",
  "typescript/no-confusing-void-expression": "error",
  "typescript/strict-boolean-expressions": "error",
  "typescript/strict-void-return": "error",
} as const;

export default defineConfig({
  env: core.env,
  extends: [core],
  ignorePatterns: [
    ...core.ignorePatterns,
    // Agent skill/reference docs are vendored guidance, not repo source.
    ".agents/**",
  ],
  options: {
    typeAware: true,
    // Stale suppressions are errors: agents add disable comments freely, so a
    // directive that no longer hides a finding must not survive review.
    reportUnusedDisableDirectives: "error",
  },
  // Ultracite ships its own bundled anti-slop plugin (same upstream rules, no
  // separate package to version). Only the triaged rules are enabled: the
  // full preset adds noisy rules (unknown-parameter/return bans, spacing) the
  // repo does not accept.
  jsPlugins: antiSlop.jsPlugins,
  rules: {
    ...typeAwareError,
    // Ultracite's core preset enables both of these at error. They are turned
    // off here: promise-function-async fights require-await + return-await
    // (every promise-returning function becomes a contradiction), and
    // no-unsafe-type-assertion flags intentional boundary narrowing that the
    // anti-slop rules already police.
    "typescript/promise-function-async": "off",
    "typescript/no-unsafe-type-assertion": "off",
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-widen-then-assert": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
  },
  // `extends` cannot override a rule an extended preset sets inside an
  // override (oxlint drops the child's conflicting rule), so the Vitest preset
  // is composed inline instead: its complete rule set is spread in, and only
  // the listed deviations follow it.
  overrides: [
    {
      files: vitest.overrides[0].files,
      plugins: vitest.overrides[0].plugins,
      rules: {
        ...vitest.overrides[0].rules,
        // The suite passes a human-readable failure message as expect's second
        // argument (Vitest's message form); the rule defaults to a single
        // argument.
        "vitest/valid-expect": ["error", { maxArgs: 2 }],
        // The preset's default cap is 5 assertions per test. This suite has
        // many integration-style tests asserting one fixture's coherent shape;
        // 15 is the cap that keeps those together while still catching giant
        // test cases (the one outlier was rewritten as a table-driven test).
        "vitest/max-expects": ["error", { max: 15 }],
        // These two rules rewrite strict `toBe(true/false)` assertions into
        // loose `toBeTruthy/Falsy` ones, which accept `0`, `""`, `null`, and
        // every other truthy/falsy value. That weakens tests and conflicts with
        // the repo's strict-boolean policy; every occurrence would be a
        // regression, so the pair is disabled in favour of the strict matcher
        // rule below.
        "vitest/prefer-to-be-falsy": "off",
        "vitest/prefer-to-be-truthy": "off",
        "vitest/prefer-strict-boolean-matchers": "error",
        // Tests deliberately pass loose `vi.fn()` spies where a void callback
        // is expected; the rule cannot tell a spy apart from a leaky callback.
        "typescript/strict-void-return": "off",
      },
    },
    // Base packages are leaves: they own pure/shared primitives and must not
    // acquire upward or sibling workspace dependencies (see package.json deps:
    // core/ipc/store/ui/i18n currently have none beyond third-party libs).
    {
      files: [
        "packages/core/**/*.ts",
        "packages/ipc/**/*.ts",
        "packages/store/**/*.ts",
        "packages/ui/**/*.ts",
        "packages/i18n/**/*.ts",
      ],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "Base packages are leaves: no @lounge/* workspace imports or paths into apps/plugins/tools.",
            [
              { regex: "^@lounge/" },
              { regex: appImportPattern },
              { regex: sourcePathEscapePattern },
            ]
          ),
        ],
      },
    },
    // packages/shell sits above core/ipc only; it must not pull in plugins,
    // store/UI, or test helpers.
    {
      files: ["packages/shell/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "packages/shell may depend only on @lounge/core and @lounge/ipc.",
            [
              { regex: pluginImportPattern },
              { regex: "^@lounge/(store|ui|i18n|testing)(/|$)" },
              { regex: appImportPattern },
              { regex: sourcePathEscapePattern },
            ]
          ),
        ],
      },
    },
    // packages/plugin-kit is the plugin API layer: core + store only.
    {
      files: ["packages/plugin-kit/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "packages/plugin-kit may depend only on @lounge/core and @lounge/store.",
            [
              { regex: pluginImportPattern },
              { regex: "^@lounge/(shell|ipc|ui|i18n|testing)(/|$)" },
              { regex: appImportPattern },
              { regex: sourcePathEscapePattern },
            ]
          ),
        ],
      },
    },
    // Plugins are leaves: they consume the plugin API/shared packages, never
    // sibling plugins, shell/ipc internals, or apps. Page-serialized modules
    // additionally may not touch Node/Electron (checked below).
    {
      files: ["plugins/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "Plugins are leaves: import shared APIs, not other plugins, shell/ipc internals, or apps.",
            [
              { regex: pluginImportPattern },
              { regex: "^@lounge/(shell|ipc)(/|$)" },
              { regex: appImportPattern },
              { regex: sourcePathEscapePattern },
            ]
          ),
        ],
      },
    },
    // Apps are composition roots; each owns its own plugin set.
    {
      files: ["apps/music/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "apps/music may not import apps/watch or watch-only plugins.",
            [
              { regex: watchPluginImportPattern },
              { regex: "^lounge-watch(/|$)" },
              { regex: "^(\\.\\./)+watch(/|$)" },
              { regex: "(^|/)apps/watch/" },
            ]
          ),
        ],
      },
    },
    {
      files: ["apps/watch/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "apps/watch may not import apps/music or music-only plugins.",
            [
              { regex: musicPluginImportPattern },
              { regex: "^lounge-music(/|$)" },
              { regex: "^(\\.\\./)+music(/|$)" },
              { regex: "(^|/)apps/music/" },
            ]
          ),
        ],
      },
    },
    // Preload runs in the renderer capability zone: it may bridge IPC, not
    // reach into main/renderer implementations directly.
    {
      files: ["apps/*/src/preload/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "Preload scripts may not import main/renderer internals or plugin packages directly.",
            [
              { regex: "^(\\.\\./)+(main|renderer)(/|$)" },
              { regex: pluginImportPattern },
              { regex: appImportPattern },
              { regex: sourcePathEscapePattern },
            ]
          ),
        ],
      },
    },
    // Debug renderer pages are plain browser code.
    {
      files: ["apps/*/src/renderer/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "Renderer code runs in the page: no Electron/Node imports or main/preload internals.",
            [
              { group: ["electron"] },
              { regex: "^node:" },
              { regex: "^(\\.\\./)+(main|preload)(/|$)" },
              { regex: appImportPattern },
              { regex: sourcePathEscapePattern },
            ]
          ),
        ],
      },
    },
    // Page-serialized plugin modules run inside the YouTube page; Node,
    // Electron, and main-process modules have no place there.
    {
      files: [
        "plugins/**/src/page.ts",
        "plugins/**/src/page/**/*.ts",
        "plugins/**/src/page-protocol.ts",
        "plugins/music/synced-lyrics/src/**/*.ts",
      ],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports(
            "Page-serialized plugin code runs in the page: no Node, Electron, shell/ipc internals, other plugins, or apps.",
            [
              { group: ["electron"] },
              { regex: "^node:" },
              { regex: pluginImportPattern },
              { regex: "^@lounge/(shell|ipc)(/|$)" },
              { regex: appImportPattern },
              { regex: sourcePathEscapePattern },
            ]
          ),
        ],
      },
    },
    // Tooling may consume workspace libraries but never app source.
    {
      files: ["tools/**/*.ts"],
      excludeFiles: testExcludeFiles,
      rules: {
        "no-restricted-imports": [
          "error",
          restrictedImports("Tools may not import app packages or paths.", [
            { regex: appImportPattern },
            { regex: sourcePathEscapePattern },
          ]),
        ],
      },
    },
  ],
});
