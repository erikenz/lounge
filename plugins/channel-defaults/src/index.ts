/**
 * `channel-defaults`: remember a volume per channel and apply it on track start.
 *
 * This is the plugin with a fully wired data path: the store write below is
 * forwarded by the app to the page's `<video>` element, so a default takes effect
 * without touching YouTube's UI.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { z } from "zod";

import {
  applyChannelDefault,
  MAX_CHANNELS,
  readChannels,
  readDefaults,
  rememberChannel,
} from "./defaults";
import { renderChannelDefaultsPanelHtml } from "./panel";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 200;
/** Rows the panel renders; the list itself keeps {@link MAX_CHANNELS}. */
const PANEL_ROWS = 12;

const followTrack = (ctx: PluginContext, author: string): void => {
  rememberChannel(ctx, author);
  applyChannelDefault(ctx, author);
};

const component = (ctx: PluginContext): PluginDisposer => {
  const initial = ctx.stateStore.get().track;
  if (initial !== null) {
    followTrack(ctx, initial.author);
  }

  let lastVideoId = initial?.videoId ?? null;

  return ctx.stateStore.subscribe((state) => {
    const { track } = state;
    if (track === null || track.videoId === lastVideoId) {
      return;
    }
    lastVideoId = track.videoId;
    followTrack(ctx, track.author);
  });
};

const overlay = (ctx: PluginContext): Promise<void> => {
  const stored = readChannels(ctx).toReversed().slice(0, PANEL_ROWS);
  const current = ctx.stateStore.get().track?.author;
  const channels =
    current === undefined || stored.includes(current)
      ? stored
      : [current, ...stored].slice(0, PANEL_ROWS);

  ctx.overlay("panel", {
    height: PANEL_HEIGHT,
    html: renderChannelDefaultsPanelHtml({
      channels,
      defaults: readDefaults(ctx),
    }),
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      channels: z.array(z.string().min(1)).max(MAX_CHANNELS).default([]),
      defaults: z.record(z.string(), z.number().min(0).max(1)).default({}),
    }),
  },
  description:
    "Applies a per-channel volume default whenever that channel plays.",
  id: "channel-defaults",
  name: "Channel defaults",
  overlay,
};

export default plugin;

// The panel's only write path: the app hands one panel command to this handler.
export { handlePanelCommand, SET_CHANNEL_DEFAULT_ACTION } from "./commands";
