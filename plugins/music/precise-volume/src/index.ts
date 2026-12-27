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
import { openOrFocus } from "@lounge/plugin-kit";
import { z } from "zod";

import { handlePanelCommand as applyPanelCommand } from "./commands";
import { renderVolumePanelHtml } from "./panel";
import {
  renderPreciseVolumeScript,
  renderPreciseVolumeTeardownScript,
} from "./script";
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
  const stored = ctx.get("volume");
  if (typeof stored === "number") {
    const remembered = roundLevel(stored);
    if (Math.abs(remembered - readVolume(ctx)) > VOLUME_EPSILON) {
      writeVolume(ctx, remembered);
    }
  }

  let last = roundLevel(readVolume(ctx));
  const unsubscribe = ctx.stateStore.subscribe((state) => {
    const volume = roundLevel(state.playback.volume);
    if (Math.abs(volume - last) <= VOLUME_EPSILON) {
      return;
    }
    last = volume;
    ctx.set("volume", volume);
  });

  const { inject } = ctx;
  let step = readStep(ctx);
  const pushScript = (): void => {
    if (inject !== undefined) {
      void inject.page(renderPreciseVolumeScript(step));
    }
  };
  pushScript();
  const unsubscribeConfig = ctx.onConfigChange(() => {
    const next = readStep(ctx);
    if (next === step) {
      return;
    }
    step = next;
    pushScript();
  });

  return () => {
    unsubscribe();
    unsubscribeConfig();
    if (inject !== undefined) {
      void inject.page(renderPreciseVolumeTeardownScript());
    }
  };
};

/**
 * Opens the panel window — the one place this plugin creates one. A request
 * while it is already open is not an error (see `openOrFocus`).
 */
const openPanel = (ctx: PluginContext): void => {
  openOrFocus(ctx, "panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderVolumePanelHtml({
      step: readStep(ctx),
      volume: readVolume(ctx),
    }),
    width: PANEL_WIDTH,
  });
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
  capabilities: { dom: true },
  component,
  config: {
    schema: z.object({
      // The lower bound matches the settings descriptor: a step the UI offers
      // must survive validation.
      step: z.number().min(MIN_STEP).max(1).default(DEFAULT_STEP),
      volume: z.number().min(0).max(1).optional(),
    }),
  },
  description: "Fine-grained volume panel that remembers the last level.",
  handlePanelCommand,
  id: "precise-volume",
  name: "Precise volume",
  openPanel,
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
    ],
  },
};

export default plugin;

// The panel's write path: the definition above carries the handler, so the app
// keeps no table of its own.
export { SET_VOLUME_ACTION } from "./commands";
