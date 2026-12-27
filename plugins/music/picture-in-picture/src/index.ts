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
  PluginDisposer,
} from "@lounge/plugin-kit";
import { openOrFocus } from "@lounge/plugin-kit";
import { z } from "zod";

import { handlePanelCommand as applyPanelCommand } from "./commands";
import { renderPipPanelHtml } from "./panel";
import {
  renderPictureInPictureScript,
  renderPictureInPictureTeardownScript,
} from "./script";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 110;
/** Short panel: sits beside ad-blocker, clear of the right-hand lyrics. */
const DEFAULT_POSITION = { x: 960, y: 640 } as const;
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[picture-in-picture] host has no page-injection seam; using the panel fallback"
    );
    return undefined;
  }
  void inject.page(renderPictureInPictureScript());
  return () => {
    void inject.page(renderPictureInPictureTeardownScript());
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
    html: renderPipPanelHtml({
      playbackAvailable: ctx.playback !== undefined,
    }),
    width: PANEL_WIDTH,
  });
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
  capabilities: { dom: true },
  component,
  config: {
    schema: z.object({}),
  },
  description: "Puts the playing video into a picture-in-picture window.",
  handlePanelCommand,
  id: "picture-in-picture",
  name: "Picture in picture",
  openPanel,
  settings: {
    fields: [],
  },
};

export default plugin;

// The panel's actions: the definition above carries the handler, so the app
// keeps no table of its own.
export { ENTER_PIP_ACTION } from "./commands";
