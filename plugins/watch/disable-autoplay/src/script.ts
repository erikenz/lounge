/**
 * Serialising the autoplay guard into a page script.
 *
 * The install program tears down a previous instance first, so a config change
 * can re-inject the whole guard without stacking listeners or timers. Teardown
 * is its own tiny program because the plugin-kit remembers the last script for
 * reload re-injection on disable.
 */
import { YOUTUBE_SELECTORS } from "@lounge/core";

import type { DisableAutoplayConfig } from "./config";
import { installDisableAutoplay } from "./engine";
import type { DisableAutoplayEngineConfig } from "./engine";

export const renderDisableAutoplayScript = (
  config: DisableAutoplayConfig
): string => {
  const engineConfig: DisableAutoplayEngineConfig = {
    applyOnce: config.applyOnce,
    blockOnLoad: config.blockOnLoad,
    blockOnNavigation: config.blockOnNavigation,
    enforceAutonav: config.enforceAutonav,
  };
  return [
    "(() => {",
    "  if (typeof window.__loungeDisableAutoplayTeardown === 'function') {",
    "    try { window.__loungeDisableAutoplayTeardown(); } catch {}",
    "  }",
    `  (${installDisableAutoplay.toString()})(${JSON.stringify(engineConfig)}, ${JSON.stringify(YOUTUBE_SELECTORS)});`,
    "})();",
  ].join("\n");
};

export const renderDisableAutoplayTeardownScript = (): string =>
  [
    "if (typeof window.__loungeDisableAutoplayTeardown === 'function') {",
    "  window.__loungeDisableAutoplayTeardown();",
    "}",
  ].join("\n");
