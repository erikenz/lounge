/**
 * `picture-in-picture`: one panel button, one playback command.
 *
 * There is no component: nothing runs until a user presses the button, and the
 * only state involved belongs to the `<video>` element in the music window, which
 * the app reaches through `ctx.playback`. The button's answer is the bridge
 * envelope — accepted or rejected — not whether the page actually entered
 * picture-in-picture: the seam is fire-and-forget, and a page-side refusal (PiP
 * needs transient user activation) is reported in the app log instead.
 */
import type {
  PanelCommandHandler,
  PluginContext,
  PluginDefinition,
} from "@lounge/plugin-kit";
import { openOrFocus } from "@lounge/plugin-kit";
import { z } from "zod";

import { handlePanelCommand as applyPanelCommand } from "./commands";
import { renderPipPanelHtml } from "./panel";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 110;
/** Short panel: sits beside ad-blocker, clear of the right-hand lyrics. */
const DEFAULT_POSITION = { x: 960, y: 640 } as const;
/**
 * Whether the panel opens on enable. Off by default: an always-on-top panel that
 * appears on every launch covers the page the app exists to show.
 */
const AUTO_OPEN_PANEL_PATH = "autoOpenPanel";
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";

/**
 * Opens the panel window — the one place this plugin creates one. A request
 * while it is already open is not an error (see `openOrFocus`).
 */
const openPanel = (ctx: PluginContext): void => {
  openOrFocus(ctx, "panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderPipPanelHtml({
      playbackAvailable: ctx.playback !== undefined,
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
  config: {
    schema: z.object({ [AUTO_OPEN_PANEL_PATH]: z.boolean().default(false) }),
  },
  description: "Puts the playing video into a picture-in-picture window.",
  handlePanelCommand,
  id: "picture-in-picture",
  name: "Picture in picture",
  openPanel,
  overlay,
  settings: {
    fields: [
      {
        key: AUTO_OPEN_PANEL_PATH,
        label: "Open control panel automatically",
        type: "boolean",
      },
    ],
  },
};

export default plugin;

// The panel's actions: the definition above carries the handler, so the app
// keeps no table of its own.
export { ENTER_PIP_ACTION } from "./commands";
