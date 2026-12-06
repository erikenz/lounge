/**
 * Panel commands for `skip-clipboard`.
 *
 * The panel copies the track in its own document and then records the skip here,
 * through {@link recordSkip} — the same writer the component's drop path uses, so
 * the panel cannot store an entry the component would refuse.
 */
import type { PanelCommandHandler } from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";

import { recordSkip } from "./skip-list";

/** Command the copy-and-mark button sends; `value` is the track's video id. */
export const RECORD_SKIP_ACTION = "record-skip";

/** The video id the value names, or a rejection. */
const toVideoId = (action: string, value: unknown): string => {
  if (typeof value !== "string" || value.trim() === "") {
    return rejectPanelCommand(action, "value must be a video id");
  }
  return value;
};

export const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action !== RECORD_SKIP_ACTION) {
    rejectPanelCommand(action, "unknown action");
  }
  recordSkip(ctx, toVideoId(action, value));
};
