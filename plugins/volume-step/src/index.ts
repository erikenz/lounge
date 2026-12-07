/**
 * `volume-step`: nudge the level by a fixed step.
 *
 * The step logic ({@link stepVolume}) is the plugin's write path: it clamps, then
 * writes through the store, which the app forwards to the page's `<video>`
 * element. The component keeps the last known level in plugin config so the panel
 * can open at that value.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { z } from "zod";

import { renderStepPanelHtml } from "./panel";
import {
  DEFAULT_STEP,
  MAX_STEP,
  MIN_STEP,
  readStep,
  readVolume,
  roundLevel,
  VOLUME_EPSILON,
} from "./step";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 120;
/** Middle of the bottom-left stack, between precise-volume and playback-speed. */
const DEFAULT_POSITION = { x: 60, y: 770 } as const;

/**
 * Remembers the live level, at one-percent granularity.
 *
 * The subscription never writes to the store, so it cannot feed itself; the
 * epsilon keeps a page-side slider drag from becoming a config write per event.
 */
const component = (ctx: PluginContext): PluginDisposer => {
  let last = roundLevel(readVolume(ctx));

  return ctx.stateStore.subscribe((state) => {
    const volume = roundLevel(state.playback.volume);
    if (Math.abs(volume - last) <= VOLUME_EPSILON) {
      return;
    }
    last = volume;
    ctx.set("volume", volume);
  });
};

const overlay = (ctx: PluginContext): Promise<void> => {
  const stored = ctx.get<number>("volume");
  ctx.overlay("panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderStepPanelHtml({
      step: readStep(ctx),
      volume: typeof stored === "number" ? roundLevel(stored) : readVolume(ctx),
    }),
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      step: z.number().min(0.001).max(1).default(DEFAULT_STEP),
      volume: z.number().min(0).max(1).optional(),
    }),
  },
  description: "Nudges the volume by a fixed step and shows the current level.",
  id: "volume-step",
  name: "Volume step",
  overlay,
  settings: {
    fields: [
      {
        key: "step",
        label: "Step size (± buttons)",
        max: MAX_STEP,
        min: MIN_STEP,
        step: MIN_STEP,
        type: "number",
      },
    ],
  },
};

export default plugin;

// The panel's only write path: the app hands one panel command to this handler.
export { handlePanelCommand, NUDGE_ACTION } from "./commands";
