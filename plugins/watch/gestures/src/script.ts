import { YOUTUBE_SELECTORS } from "@lounge/core";

import type { GesturesConfig } from "./config";
import { installGestures } from "./engine";
import type { GesturesEngineConfig } from "./engine";

export const renderGesturesScript = (config: GesturesConfig): string => {
  const engineConfig: GesturesEngineConfig = {
    seek: config.seek,
    seekSecondsPer100Px: config.seekSecondsPer100Px,
    speed: config.speed,
    speedPer100Px: config.speedPer100Px,
    volume: config.volume,
    volumePer100Px: config.volumePer100Px,
    wheelVolume: config.wheelVolume,
    wheelVolumeStep: config.wheelVolumeStep,
  };
  return [
    "(() => {",
    "  if (typeof window.__loungeGesturesTeardown === 'function') {",
    "    try { window.__loungeGesturesTeardown(); } catch {}",
    "  }",
    `  (${installGestures.toString()})(${JSON.stringify(engineConfig)}, ${JSON.stringify(YOUTUBE_SELECTORS)});`,
    "})();",
  ].join("\n");
};

export const renderGesturesTeardownScript = (): string =>
  [
    "if (typeof window.__loungeGesturesTeardown === 'function') {",
    "  window.__loungeGesturesTeardown();",
    "}",
  ].join("\n");
