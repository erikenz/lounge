/**
 * Panel commands for `picture-in-picture`.
 *
 * The panel asks for one thing, and the plugin hands it to the app's playback
 * seam. There is no state to write: the `<video>` element owns whether it is in
 * picture-in-picture, and this app never reads the page.
 */
import type { PanelCommandHandler } from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";

/** Command the panel button sends; it carries no value. */
export const ENTER_PIP_ACTION = "enter-pip";

export const handlePanelCommand: PanelCommandHandler = (ctx, action) => {
  if (action !== ENTER_PIP_ACTION) {
    rejectPanelCommand(action, "unknown action");
  }

  const { playback } = ctx;
  if (playback === undefined) {
    rejectPanelCommand(action, "this host has no playback seam");
    return;
  }

  playback.enterPip();
};
