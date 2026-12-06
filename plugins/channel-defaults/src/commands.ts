/**
 * Panel commands for `channel-defaults`.
 *
 * A row sends one author and one level; the write goes through
 * {@link setChannelDefault}, the same helper the component uses, so the panel
 * cannot bypass the clamping or the config schema.
 */
import type { PanelCommandHandler } from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";

import { setChannelDefault } from "./defaults";

/** Command a panel row sends; `value` is `{ author, volume }`. */
export const SET_CHANNEL_DEFAULT_ACTION = "set-channel-default";

interface ChannelDefaultCommand {
  readonly author: string;
  readonly volume: number;
}

const isLevel = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

/** The `{ author, volume }` pair the value names, or a rejection. */
const toCommand = (action: string, value: unknown): ChannelDefaultCommand => {
  if (
    typeof value !== "object" ||
    value === null ||
    !("author" in value) ||
    !("volume" in value)
  ) {
    return rejectPanelCommand(action, "value must be { author, volume }");
  }
  const { author, volume } = value;
  if (typeof author !== "string" || author.trim() === "") {
    return rejectPanelCommand(action, "value.author must be a channel name");
  }
  if (!isLevel(volume)) {
    return rejectPanelCommand(action, "value.volume must be a 0..1 level");
  }
  return { author, volume };
};

export const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action !== SET_CHANNEL_DEFAULT_ACTION) {
    rejectPanelCommand(action, "unknown action");
  }
  const { author, volume } = toCommand(action, value);
  setChannelDefault(ctx, author, volume);
};
