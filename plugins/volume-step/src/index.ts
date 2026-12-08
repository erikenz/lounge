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
import { PluginKitError } from "@lounge/plugin-kit";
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

/** A duplicate-overlay rejection: the panel is already on screen. */
const isAlreadyOpen = (error: unknown): boolean =>
  error instanceof PluginKitError && error.code === "duplicate-overlay";

/**
 * Opens the panel window — the one place this plugin creates one.
 *
 * A second request while the panel is already open is not an error: the overlay
 * service refuses a duplicate window for the same name, which is the answer (the
 * panel the caller wanted is on screen), so it is swallowed here rather than
 * turning a menu click into a crash.
 */
const openPanel = (ctx: PluginContext): void => {
  const stored = ctx.get<number>("volume");
  try {
    ctx.overlay("panel", {
      defaultPosition: DEFAULT_POSITION,
      height: PANEL_HEIGHT,
      html: renderStepPanelHtml({
        step: readStep(ctx),
        volume:
          typeof stored === "number" ? roundLevel(stored) : readVolume(ctx),
      }),
      width: PANEL_WIDTH,
    });
  } catch (error) {
    if (!isAlreadyOpen(error)) {
      throw error;
    }
  }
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

// The panel's write path: the app hands one panel command to this handler.
export { NUDGE_ACTION } from "./commands";
export { handlePanelCommand };
