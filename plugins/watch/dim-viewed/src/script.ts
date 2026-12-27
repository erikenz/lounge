import { YOUTUBE_SELECTORS } from "@lounge/core";

import type { DimViewedReadConfig } from "./config";
import { installDimViewed } from "./engine";
import type { DimViewedEngineConfig } from "./engine";

export const renderDimViewedScript = (config: DimViewedReadConfig): string => {
  const engineConfig: DimViewedEngineConfig = { opacity: config.opacity };
  return [
    "(() => {",
    "  if (typeof window.__loungeDimViewedTeardown === 'function') {",
    "    try { window.__loungeDimViewedTeardown(); } catch {}",
    "  }",
    `  (${installDimViewed.toString()})(${JSON.stringify(engineConfig)}, ${JSON.stringify(YOUTUBE_SELECTORS)});`,
    "})();",
  ].join("\n");
};

export const renderDimViewedTeardownScript = (): string =>
  [
    "if (typeof window.__loungeDimViewedTeardown === 'function') {",
    "  window.__loungeDimViewedTeardown();",
    "}",
  ].join("\n");
