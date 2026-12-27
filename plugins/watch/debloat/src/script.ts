import { YOUTUBE_SELECTORS } from "@lounge/core";

import type { DebloatConfig } from "./config";
import { installDebloat } from "./engine";
import type { DebloatEngineConfig } from "./engine";

export const renderDebloatScript = (config: DebloatConfig): string => {
  const engineConfig: DebloatEngineConfig = {
    hideShortsShelf: config.hideShortsShelf,
  };
  return [
    "(() => {",
    "  if (typeof window.__loungeDebloatTeardown === 'function') {",
    "    try { window.__loungeDebloatTeardown(); } catch {}",
    "  }",
    `  (${installDebloat.toString()})(${JSON.stringify(engineConfig)}, ${JSON.stringify(YOUTUBE_SELECTORS)});`,
    "})();",
  ].join("\n");
};

export const renderDebloatTeardownScript = (): string =>
  [
    "if (typeof window.__loungeDebloatTeardown === 'function') {",
    "  window.__loungeDebloatTeardown();",
    "}",
  ].join("\n");
