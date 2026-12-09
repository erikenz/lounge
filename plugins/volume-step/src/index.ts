/**
 * `volume-step`: nudge the level by a fixed step.
 *
 * The step logic ({@link stepVolume}) is the plugin's write path: it clamps, then
 * writes through the store, which the app forwards to the page's `<video>`
 * element. The component keeps the last known level in plugin config so the panel
 * can open at that value.
 */
import type {
  PanelCommandHandler,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { openOrFocus } from "@lounge/plugin-kit";
import { z } from "zod";

import { handlePanelCommand as applyPanelCommand } from "./commands";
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
 * Whether the panel opens on enable. Off by default: an always-on-top panel that
 * appears on every launch covers the page the app exists to show.
 */
const AUTO_OPEN_PANEL_PATH = "autoOpenPanel";
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";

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

/**
 * Opens the panel window — the one place this plugin creates one. A request
 * while it is already open is not an error (see `openOrFocus`).
 */
const openPanel = (ctx: PluginContext): void => {
  const stored = ctx.get<number>("volume");
  openOrFocus(ctx, "panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderStepPanelHtml({
      step: readStep(ctx),
      volume: typeof stored === "number" ? roundLevel(stored) : readVolume(ctx),
    }),
    width: PANEL_WIDTH,
  });
};

/** Startup: only a user who asked for the panel gets it. */
const overlay = (ctx: PluginContext): Promise<void> => {
  if (ctx.get<boolean>(AUTO_OPEN_PANEL_PATH) === true) {
    openPanel(ctx);
  }
  return Promise.resolve();
};

/**
 * The panel's commands, plus the one action that needs the window itself.
 * `open-panel` is handled here because opening the window is this module's
 * concern; every other action belongs to the panel's own write path.
 */
const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action === OPEN_PANEL_ACTION) {
    openPanel(ctx);
    return;
  }
  applyPanelCommand(ctx, action, value);
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      [AUTO_OPEN_PANEL_PATH]: z.boolean().default(false),
      step: z.number().min(0.001).max(1).default(DEFAULT_STEP),
      volume: z.number().min(0).max(1).optional(),
    }),
  },
  description: "Nudges the volume by a fixed step and shows the current level.",
  handlePanelCommand,
  id: "volume-step",
  name: "Volume step",
  openPanel,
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
      {
        key: AUTO_OPEN_PANEL_PATH,
        label: "Open control panel automatically",
        type: "boolean",
      },
    ],
  },
};

export default plugin;

// The panel's write path: the definition above carries the handler, so the app
// keeps no table of its own.
export { NUDGE_ACTION } from "./commands";
