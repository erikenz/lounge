/**
 * Panel commands for `precise-volume`.
 *
 * The panel's slider asks for one level; the answer is the plugin's own writer
 * ({@link writeVolume}), not a second path into the store, and the component then
 * mirrors the value into config exactly as it does for a page-side change.
 */
import type { PanelCommandHandler } from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";

import { roundLevel, writeVolume } from "./volume";

/** Command the panel's slider sends; `value` is the requested 0..1 level. */
export const SET_VOLUME_ACTION = "set-volume";

/** The level the value names, or a rejection: an out-of-range level is a bug. */
const toLevel = (action: string, value: unknown): number => {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    return rejectPanelCommand(action, "value must be a finite 0..1 level");
  }
  return roundLevel(value);
};

export const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action !== SET_VOLUME_ACTION) {
    rejectPanelCommand(action, "unknown action");
  }
  writeVolume(ctx, toLevel(action, value));
};
