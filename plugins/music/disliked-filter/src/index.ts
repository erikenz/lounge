/**
 * `disliked-filter`: keep a local blocklist, skip blocked tracks on track
 * start through the transport seam, and hide them in lists.
 */
import type {
  PanelCommandHandler,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { openOrFocus, rejectPanelCommand } from "@lounge/plugin-kit";
import { z } from "zod";

import {
  addBlocked,
  BLOCKED_PATH,
  isBlocked,
  readBlocked,
  readHideInLists,
  removeBlocked,
} from "./blocklist";
import { renderDislikedPanelHtml } from "./panel";
import {
  renderDislikedFilterScript,
  renderDislikedFilterTeardownScript,
} from "./script";

const HIDE_PATH = "hideInLists";
const PANEL_WIDTH = 320;
const PANEL_HEIGHT = 300;
const DEFAULT_POSITION = { x: 60, y: 640 } as const;
export const OPEN_PANEL_ACTION = "open-panel";

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  let lastVideoId = ctx.stateStore.get().track?.videoId ?? null;

  const skipIfBlocked = (): void => {
    const { track } = ctx.stateStore.get();
    if (track === null || !isBlocked(readBlocked(ctx), track.videoId)) {
      return;
    }
    if (ctx.transport === undefined) {
      console.warn("[disliked-filter] host has no transport seam; cannot skip");
      return;
    }
    ctx.transport.send("next");
  };

  const pushScript = (): void => {
    if (inject === undefined) {
      return;
    }
    void inject.page(
      renderDislikedFilterScript({
        blockedIds: readBlocked(ctx).map((entry) => entry.videoId),
        hideInLists: readHideInLists(ctx),
      })
    );
  };

  pushScript();
  skipIfBlocked();
  const unsubscribeState = ctx.stateStore.subscribe((state) => {
    const videoId = state.track?.videoId ?? null;
    if (videoId === null || videoId === lastVideoId) {
      return;
    }
    lastVideoId = videoId;
    skipIfBlocked();
  });
  const unsubscribeConfig = ctx.onConfigChange(() => {
    pushScript();
  });

  return () => {
    unsubscribeState();
    unsubscribeConfig();
    if (inject !== undefined) {
      void inject.page(renderDislikedFilterTeardownScript());
    }
  };
};

const openPanel = (ctx: PluginContext): void => {
  openOrFocus(ctx, "panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderDislikedPanelHtml({ blocked: readBlocked(ctx) }),
    width: PANEL_WIDTH,
  });
};

const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action === OPEN_PANEL_ACTION) {
    openPanel(ctx);
    return;
  }
  if (action === "block-current") {
    const { track } = ctx.stateStore.get();
    if (track === null) {
      rejectPanelCommand(action, "no track is playing");
      return;
    }
    ctx.set(
      BLOCKED_PATH,
      addBlocked(readBlocked(ctx), {
        author: track.author,
        title: track.title,
        videoId: track.videoId,
      })
    );
    return;
  }
  if (action === "unblock") {
    if (typeof value !== "string" || value === "") {
      rejectPanelCommand(action, "value must be a video id");
      return;
    }
    ctx.set(BLOCKED_PATH, removeBlocked(readBlocked(ctx), value));
    return;
  }
  rejectPanelCommand(action, "unknown action");
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: {
    schema: z.object({
      [BLOCKED_PATH]: z
        .array(
          z.object({
            author: z.string().default(""),
            title: z.string().default(""),
            videoId: z.string().min(1),
          })
        )
        .default([]),
      [HIDE_PATH]: z.boolean().default(true),
    }),
  },
  description:
    "Skips blocked tracks and hides them from queues and playlists; keep a local blocklist.",
  handlePanelCommand,
  id: "disliked-filter",
  name: "Skip disliked songs",
  openPanel,
  settings: {
    fields: [
      {
        key: HIDE_PATH,
        label: "Hide blocked tracks in queues and playlists",
        type: "boolean",
      },
    ],
  },
};

export default plugin;
