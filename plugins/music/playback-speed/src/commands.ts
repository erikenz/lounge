/**
 * Panel commands for `playback-speed`.
 *
 * A preset button asks for one absolute rate. The write goes through the app's
 * playback seam and the rate is remembered, so the component knows what is
 * already in place on the next track start.
 */
import type { PanelCommandHandler } from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";

import { isRate, rememberAppliedRate } from "./speed";

/** Command a preset button sends; `value` is the requested rate. */
export const SET_SPEED_ACTION = "set-speed";

/** The rate the value names, or a rejection: an unsupported rate is a bug. */
const toRate = (action: string, value: unknown): number => {
  if (!isRate(value)) {
    return rejectPanelCommand(action, "value must be a 0.25..4 playback rate");
  }
  return value;
};

export const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action !== SET_SPEED_ACTION) {
    rejectPanelCommand(action, "unknown action");
  }

  const { playback } = ctx;
  if (playback === undefined) {
    rejectPanelCommand(action, "this host has no playback seam");
    return;
  }

  const rate = toRate(action, value);
  rememberAppliedRate(ctx, rate);
  playback.setSpeed(rate);
};
