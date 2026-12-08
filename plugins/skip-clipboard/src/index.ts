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
  PanelCommandHandler,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { PluginKitError } from "@lounge/plugin-kit";
import { z } from "zod";

import { handlePanelCommand as applyPanelCommand } from "./commands";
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
/**
 * Whether the panel opens on enable. Off by default: an always-on-top panel that
 * appears on every launch covers the page the app exists to show.
 */
const AUTO_OPEN_PANEL_PATH = "autoOpenPanel";
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";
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
  if (ctx.get<boolean>(AUTO_OPEN_PANEL_PATH) === true) {
    openPanel(ctx);
  }
  return Promise.resolve();
};

/** A duplicate-overlay rejection: the panel is already on screen. */
const isAlreadyOpen = (error: unknown): boolean =>
  error instanceof PluginKitError && error.code === "duplicate-overlay";

/**
 * Opens the panel window — the one place this plugin creates one.
 *
 * A second request while the panel is already open is not an error: the overlay
 * service refuses a duplicate window for the same name, which is the answer (the
 * panel the caller wanted is on screen), so it is swallowed here rather than
 * turning a menu click into a crash.
 */
const openPanel = (ctx: PluginContext): void => {
  const { track } = ctx.stateStore.get();
  try {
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
  } catch (error) {
    if (!isAlreadyOpen(error)) {
      throw error;
    }
  }
};

/**
 * The panel's commands, plus the one action that needs the window itself.
 * `open-panel` is handled here because opening the window is this module's
 * concern; every other action belongs to the panel's own write path.
 */
const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action === OPEN_PANEL_ACTION) {
    openPanel(ctx);
    return;
  }
  applyPanelCommand(ctx, action, value);
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      [AUTO_OPEN_PANEL_PATH]: z.boolean().default(false),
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
  openPanel,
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
      {
        key: AUTO_OPEN_PANEL_PATH,
        label: "Open control panel automatically",
        type: "boolean",
      },
    ],
  },
};

export default plugin;

// The panel's write path: the app hands one panel command to this handler.
export { RECORD_SKIP_ACTION } from "./commands";
export { handlePanelCommand };
