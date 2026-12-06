/**
 * Panel commands for `volume-step`.
 *
 * `+` / `-` send one nudge; the arithmetic is the plugin's existing
 * {@link stepVolume}, so the panel cannot disagree with the component about
 * clamping or about the step size.
 */
import type { PanelCommandHandler } from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";

import { stepVolume } from "./step";
import type { VolumeDirection } from "./step";

/** Command the `+` / `-` buttons send; `value` is `1` or `-1`. */
export const NUDGE_ACTION = "nudge";

/** The one direction the value names, or a rejection. */
const toDirection = (action: string, value: unknown): VolumeDirection => {
  if (value === 1) {
    return 1;
  }
  if (value === -1) {
    return -1;
  }
  return rejectPanelCommand(action, "value must be 1 or -1");
};

export const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action !== NUDGE_ACTION) {
    rejectPanelCommand(action, "unknown action");
  }
  stepVolume(ctx, toDirection(action, value));
};
