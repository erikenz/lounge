/**
 * `precise-volume`: a 0.01-step volume panel plus the memory of the last level.
 *
 * The component owns the data path (config <-> store); the overlay owns the
 * panel document. Nothing here reads the YouTube page: the live level comes from
 * `ctx.stateStore` and every write goes through the store's writer.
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
import { renderVolumePanelHtml } from "./panel";
import {
  DEFAULT_STEP,
  MAX_STEP,
  MIN_STEP,
  readStep,
  readVolume,
  roundLevel,
  VOLUME_EPSILON,
  writeVolume,
} from "./volume";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 120;
/** Top of the bottom-left stack: the volume panels read as one column. */
const DEFAULT_POSITION = { x: 60, y: 640 } as const;
/**
 * Whether the panel opens on enable. Off by default: an always-on-top panel that
 * appears on every launch covers the page the app exists to show.
 */
const AUTO_OPEN_PANEL_PATH = "autoOpenPanel";
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";

/**
 * Applies the remembered level once, then keeps remembering the live one.
 *
 * Writes to config only happen when the level moved by at least one panel step,
 * so dragging the page's own slider does not turn into a config write per
 * event. The store is never written from the subscription, so there is no loop.
 */
const component = (ctx: PluginContext): PluginDisposer => {
  const stored = ctx.get<number>("volume");
  if (typeof stored === "number") {
    const remembered = roundLevel(stored);
    if (Math.abs(remembered - readVolume(ctx)) > VOLUME_EPSILON) {
      writeVolume(ctx, remembered);
    }
  }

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
 * Opens the panel window — the one place this plugin creates one.
 *
 * A second request while the panel is already open is not an error: the overlay
 * service refuses a duplicate window for the same name, which is the answer (the
 * panel the caller wanted is on screen), so it is swallowed here rather than
 * turning a menu click into a crash.
 */
const openPanel = (ctx: PluginContext): void => {
  try {
    ctx.overlay("panel", {
      defaultPosition: DEFAULT_POSITION,
      height: PANEL_HEIGHT,
      html: renderVolumePanelHtml({
        step: readStep(ctx),
        volume: readVolume(ctx),
      }),
      width: PANEL_WIDTH,
    });
  } catch (error) {
    if (!isAlreadyOpen(error)) {
      throw error;
    }
  }
};

/** A duplicate-overlay rejection: the panel is already on screen. */
const isAlreadyOpen = (error: unknown): boolean =>
  error instanceof PluginKitError && error.code === "duplicate-overlay";

/** Startup: only a user who asked for the panel gets it. */
const overlay = (ctx: PluginContext): Promise<void> => {
  if (ctx.get<boolean>(AUTO_OPEN_PANEL_PATH) === true) {
    openPanel(ctx);
  }
  return Promise.resolve();
};

/**
 * The panel's commands, plus the one action that needs the window itself.
 *
 * `open-panel` is handled here, not in `commands.ts`, because opening the window
 * is this module's concern; every other action belongs to the panel's own write
 * path.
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
      // The lower bound matches the settings descriptor: a step the UI offers
      // must survive validation.
      step: z.number().min(MIN_STEP).max(1).default(DEFAULT_STEP),
      volume: z.number().min(0).max(1).optional(),
    }),
  },
  description: "Fine-grained volume panel that remembers the last level.",
  id: "precise-volume",
  name: "Precise volume",
  openPanel,
  overlay,
  settings: {
    fields: [
      {
        key: "step",
        label: "Adjustment step (slider)",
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
export { SET_VOLUME_ACTION } from "./commands";
export { handlePanelCommand };
