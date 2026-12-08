/**
 * `channel-defaults`: remember a volume per channel and apply it on track start.
 *
 * This is the plugin with a fully wired data path: the store write below is
 * forwarded by the app to the page's `<video>` element, so a default takes effect
 * without touching YouTube's UI.
 */
import type { LoungeState, Track } from "@lounge/core";
import type {
  PanelCommandHandler,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { PluginKitError } from "@lounge/plugin-kit";
import { z } from "zod";

import { handlePanelCommand as applyPanelCommand } from "./commands";
import {
  applyChannelDefault,
  defaultFor,
  MAX_CHANNELS,
  readChannels,
  readDefaults,
  rememberChannel,
  VOLUME_EPSILON,
  writeVolume,
} from "./defaults";
import { renderChannelDefaultsPanelHtml } from "./panel";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 200;
/** Too tall for the bottom-left stack; opens above it on the left. */
const DEFAULT_POSITION = { x: 360, y: 800 } as const;
/** Rows the panel renders; the list itself keeps {@link MAX_CHANNELS}. */
const PANEL_ROWS = 12;
/**
 * Whether the panel opens on enable. Off by default: an always-on-top panel that
 * appears on every launch covers the page the app exists to show.
 */
const AUTO_OPEN_PANEL_PATH = "autoOpenPanel";
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";

/** One armed re-assert: the level and the track start it belongs to. */
interface ReassertMarker {
  readonly level: number;
  readonly videoId: string;
}

/**
 * Applies a channel default on track start, then re-asserts it once.
 *
 * YouTube restores its own stored volume during player initialisation and the
 * video hook forwards that `volumechange` into the store, so the two events
 * (track start, restore) can arrive in either order. Waiting for the restore is
 * not enough: it often lands before the store knows the new `videoId`, so it
 * matches no pending entry and the default is never applied.
 *
 * So a track start writes the default immediately and then arms one re-assert
 * for that `videoId`. The next volume change on that same track either differs
 * from the default — a late restore or a user change — and the default is
 * written once more, or it already equals the default (the echo of our own
 * write) and the marker is dropped without a write. That covers restore-before-
 * track (immediate write wins) and track-before-restore (the re-assert wins) at
 * the cost of at most one extra write per track start. A genuine user change
 * inside that first volume event is therefore stomped once; accepted for v1.
 * After the marker is spent, user changes stand.
 */
const component = (ctx: PluginContext): PluginDisposer => {
  const initial = ctx.stateStore.get().track;
  let lastVideoId = initial?.videoId ?? null;
  let lastVolume = ctx.stateStore.get().playback.volume;
  let reassert: ReassertMarker | null = null;

  const startTrack = (track: Track): void => {
    lastVideoId = track.videoId;
    rememberChannel(ctx, track.author);
    // A new track replaces whatever the previous one had armed.
    reassert = null;
    const level = defaultFor(readDefaults(ctx), track.author);
    if (level === undefined) {
      return;
    }
    applyChannelDefault(ctx, track.author);
    lastVolume = ctx.stateStore.get().playback.volume;
    // Armed after the write: the write's own notification must not spend it.
    reassert = { level, videoId: track.videoId };
  };

  const handleVolumeChange = (state: LoungeState): void => {
    const armed = reassert;
    if (armed === null || state.track?.videoId !== armed.videoId) {
      return;
    }
    // Cleared before the write: its echo must not re-enter this branch.
    reassert = null;
    if (Math.abs(armed.level - state.playback.volume) <= VOLUME_EPSILON) {
      return;
    }
    writeVolume(ctx, armed.level);
    lastVolume = ctx.stateStore.get().playback.volume;
  };

  // Plugin enabled mid-track: apply once now, with the same re-assert armed.
  if (initial !== null) {
    startTrack(initial);
  }

  return ctx.stateStore.subscribe((state) => {
    const volumeChanged = !Object.is(state.playback.volume, lastVolume);
    lastVolume = state.playback.volume;
    // Volume first: a patch carrying both belongs to the outgoing track.
    if (volumeChanged) {
      handleVolumeChange(state);
    }
    const { track } = state;
    if (track !== null && track.videoId !== lastVideoId) {
      startTrack(track);
    }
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
  const stored = readChannels(ctx).toReversed().slice(0, PANEL_ROWS);
  const current = ctx.stateStore.get().track?.author;
  const channels =
    current === undefined || stored.includes(current)
      ? stored
      : [current, ...stored].slice(0, PANEL_ROWS);

  try {
    ctx.overlay("panel", {
      defaultPosition: DEFAULT_POSITION,
      height: PANEL_HEIGHT,
      html: renderChannelDefaultsPanelHtml({
        channels,
        defaults: readDefaults(ctx),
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
      channels: z.array(z.string().min(1)).max(MAX_CHANNELS).default([]),
      defaults: z.record(z.string(), z.number().min(0).max(1)).default({}),
    }),
  },
  description:
    "Applies a per-channel volume default whenever that channel plays.",
  id: "channel-defaults",
  name: "Channel defaults",
  openPanel,
  overlay,
  settings: {
    fields: [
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
export { SET_CHANNEL_DEFAULT_ACTION } from "./commands";
export { handlePanelCommand };
