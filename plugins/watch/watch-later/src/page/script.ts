/**
 * Serialising the Watch Later page engine.
 *
 * The wrapper tears down a previous instance before installing the new one, so
 * config/language changes re-inject cleanly. `config` and `strings` are JSON
 * data; the engine itself carries all helpers nested inside its function body.
 */
import { YOUTUBE_SELECTORS } from "@lounge/core";

import type { WatchLaterPageStrings } from "../strings";
import { installWatchLater } from "./engine";
import type { WatchLaterEngineConfig } from "./engine";

export const renderWatchLaterScript = (
  config: WatchLaterEngineConfig,
  strings: WatchLaterPageStrings
): string =>
  [
    "(() => {",
    "  if (typeof window.__loungeWatchLaterTeardown === 'function') {",
    "    try { window.__loungeWatchLaterTeardown(); } catch {}",
    "  }",
    `  (${installWatchLater.toString()})(${JSON.stringify(config)}, ${JSON.stringify(strings)}, ${JSON.stringify(YOUTUBE_SELECTORS)});`,
    "})();",
  ].join("\n");

export const renderWatchLaterTeardownScript = (): string =>
  [
    "if (typeof window.__loungeWatchLaterTeardown === 'function') {",
    "  window.__loungeWatchLaterTeardown();",
    "}",
  ].join("\n");
