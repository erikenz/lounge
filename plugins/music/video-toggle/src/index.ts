/**
 * `video-toggle`: prefer the song/cover view by default, keep YTM's own
 * Song/Video switcher available, and force the song view for audio-only tracks.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { z } from "zod";

import {
  DEFAULT_VIDEO_MODE,
  renderVideoToggleScript,
  renderVideoToggleTeardownScript,
  VIDEO_MODES,
} from "./script";
import type { VideoMode } from "./script";

const DEFAULT_MODE_PATH = "defaultMode";

const readMode = (ctx: PluginContext): VideoMode => {
  const stored = ctx.get(DEFAULT_MODE_PATH);
  return VIDEO_MODES.find((mode) => mode === stored) ?? DEFAULT_VIDEO_MODE;
};

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[video-toggle] host has no page-injection seam; video toggle is inactive"
    );
    return undefined;
  }
  let mode = readMode(ctx);
  const push = (): void => {
    void inject.page(renderVideoToggleScript(mode));
  };
  push();
  const unsubscribe = ctx.onConfigChange(() => {
    const next = readMode(ctx);
    if (next === mode) {
      return;
    }
    mode = next;
    push();
  });
  return () => {
    unsubscribe();
    void inject.page(renderVideoToggleTeardownScript());
  };
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: {
    schema: z.object({
      [DEFAULT_MODE_PATH]: z.enum(VIDEO_MODES).default(DEFAULT_VIDEO_MODE),
    }),
  },
  description:
    "Turns off the video to keep the song cover, or switches video tracks to their song version.",
  id: "video-toggle",
  name: "Video toggle",
  settings: {
    fields: [
      {
        key: DEFAULT_MODE_PATH,
        label: "Default playback mode",
        options: [
          { label: "Song (cover art)", value: "song" },
          { label: "Video", value: "video" },
        ],
        type: "select",
      },
    ],
  },
};

export default plugin;
