/**
 * `skip-clipboard`: copy the current track, and remember the ones you meant to
 * skip.
 *
 * The component reacts to track starts. When a track on the local skip list
 * comes back, the entry is dropped with a console warning: v1 has no transport
 * seam, so a plugin can neither skip nor block playback, and keeping the entry
 * would only produce the same warning on every start.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { z } from "zod";

import { renderSkipPanelHtml } from "./panel";
import {
  clearSkip,
  formatSkipLabel,
  isSkipped,
  MAX_CAPACITY,
  MIN_CAPACITY,
  readSkipList,
  SKIP_LIST_CAPACITY,
} from "./skip-list";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 140;
/** Beside the volume stack: the panel for the track on screen right now. */
const DEFAULT_POSITION = { x: 360, y: 640 } as const;

const component = (ctx: PluginContext): PluginDisposer => {
  let lastVideoId = ctx.stateStore.get().track?.videoId ?? null;

  return ctx.stateStore.subscribe((state) => {
    const videoId = state.track?.videoId ?? null;
    if (videoId === null || videoId === lastVideoId) {
      return;
    }
    lastVideoId = videoId;
    if (!isSkipped(ctx, videoId)) {
      return;
    }
    console.warn(
      `[skip-clipboard] "${videoId}" is on the skip list, but v1 cannot move the page's transport; dropping the entry`
    );
    clearSkip(ctx, videoId);
  });
};

const overlay = (ctx: PluginContext): Promise<void> => {
  const { track } = ctx.stateStore.get();
  ctx.overlay("panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderSkipPanelHtml({
      label: formatSkipLabel(track),
      skipped: readSkipList(ctx).length,
      videoId: track === null ? null : track.videoId,
    }),
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      cap: z
        .number()
        .min(MIN_CAPACITY)
        .max(MAX_CAPACITY)
        .default(SKIP_LIST_CAPACITY),
      skipped: z.array(z.string().min(1)).max(MAX_CAPACITY).default([]),
    }),
  },
  description: "Copy title — author and keep a local skip list.",
  id: "skip-clipboard",
  name: "Skip clipboard",
  overlay,
  settings: {
    fields: [
      {
        key: "cap",
        label: "Skip list size limit",
        max: MAX_CAPACITY,
        min: MIN_CAPACITY,
        step: 1,
        type: "number",
      },
    ],
  },
};

export default plugin;

// The panel's only write path: the app hands one panel command to this handler.
export { handlePanelCommand, RECORD_SKIP_ACTION } from "./commands";
