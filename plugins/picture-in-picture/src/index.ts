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
import type { PluginDefinition } from "@lounge/plugin-kit";

import { renderPipPanelHtml } from "./panel";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 110;

const overlay = (
  ctx: Parameters<NonNullable<PluginDefinition["overlay"]>>[0]
) => {
  ctx.overlay("panel", {
    height: PANEL_HEIGHT,
    html: renderPipPanelHtml({ playbackAvailable: ctx.playback !== undefined }),
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  description: "Puts the playing video into a picture-in-picture window.",
  id: "picture-in-picture",
  name: "Picture in picture",
  overlay,
};

export default plugin;

// The panel's only action: the app hands one panel command to this handler.
export { ENTER_PIP_ACTION, handlePanelCommand } from "./commands";
