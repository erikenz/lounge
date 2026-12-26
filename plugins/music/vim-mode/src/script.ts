/**
 * Serialising the engine into a page script.
 *
 * Same technique as the media-session installer and the overlay panels: real
 * module functions are turned into source with `Function.prototype.toString` and
 * the result is executed in the music window's main world. That keeps ONE
 * implementation that is typechecked, linted and unit-tested, instead of a
 * hand-written string that only the page ever sees.
 *
 * Everything the engine needs is passed in as JSON or as a serialised function —
 * never captured from this module's scope, because that scope does not exist in
 * the page.
 */
import { installVimEngine, VIM_ENGINE_CONSTANTS } from "./engine";
import type { VimEngineConfig, VimEngineHooks } from "./engine";
import { hintLabels, matchKeySequence } from "./keymap";

/** The engine's program: the hooks object, then the install call. */
export const renderVimEngineScript = (config: VimEngineConfig): string => {
  const hooks = [
    `hintLabels: ${hintLabels.toString()}`,
    `matchKeySequence: ${matchKeySequence.toString()}`,
  ].join(",\n");

  // Wrapped in an IIFE on purpose: a second injection into the same page would
  // otherwise redeclare `hooks` in the global lexical scope and fail with a
  // SyntaxError — the install guard could never run. The IIFE keeps each run's
  // locals to itself, which is what makes re-enable safe.
  return [
    "(() => {",
    `const hooks = {\n${hooks}\n};`,
    `(${installVimEngine.toString()})(${JSON.stringify(config)}, hooks, ${JSON.stringify(VIM_ENGINE_CONSTANTS)});`,
    "})();",
  ].join("\n");
};

/**
 * The uninstall program, run on disable.
 *
 * The engine registers its own teardown on the page window, so the plugin's
 * disposer does not need to know what the engine attached — only that it must
 * take it all down.
 */
export const renderVimEngineTeardownScript = (): string =>
  [
    "if (typeof window.__loungeVimTeardown === 'function') {",
    "  window.__loungeVimTeardown();",
    "}",
  ].join("\n");

/** The hook names the serialised script must define; asserted by the tests. */
export const VIM_ENGINE_HOOK_NAMES: readonly (keyof VimEngineHooks)[] = [
  "hintLabels",
  "matchKeySequence",
];
