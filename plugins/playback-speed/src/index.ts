/**
 * `playback-speed`: a preset panel plus a default rate applied per track.
 *
 * The component re-applies the configured default on every track start, which is
 * what makes it a default rather than a one-off: YouTube resets the element's
 * rate as it initialises a new track. The rate this plugin last applied is
 * remembered in config, so a preset chosen in the panel is not re-sent on the next
 * start and a start whose rate already matches sends nothing at all.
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
import { renderSpeedPanelHtml } from "./panel";
import {
  APPLIED_RATE_PATH,
  DEFAULT_RATE,
  DEFAULT_RATE_PATH,
  MAX_RATE,
  MIN_RATE,
  RATE_STEP,
  readAppliedRate,
  readDefaultRate,
  rememberAppliedRate,
} from "./speed";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 130;
/** Bottom of the bottom-left stack, under the two volume panels. */
const DEFAULT_POSITION = { x: 60, y: 900 } as const;
/**
 * Whether the panel opens on enable. Off by default: an always-on-top panel that
 * appears on every launch covers the page the app exists to show.
 */
const AUTO_OPEN_PANEL_PATH = "autoOpenPanel";
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";
/** Two rates closer than this are the same rate: the wire carries doubles. */
const RATE_EPSILON = 0.001;

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { playback } = ctx;

  if (playback === undefined) {
    console.warn("[playback-speed] host has no playback seam; no rate applied");
    return;
  }

  /**
   * Sends one rate unless it is already in place.
   *
   * The applied rate is read from config on every call, never shadowed here: the
   * panel's command handler writes it too, and a local copy would miss a preset
   * chosen while this track was playing — the next track start would then think
   * the old rate was still on the element.
   *
   * `force` is for enable: the remembered rate describes what this plugin sent in
   * a previous session, while the page starts at 1x, so the first send must
   * happen regardless.
   */
  const apply = (rate: number, force: boolean): void => {
    const applied = readAppliedRate(ctx);
    if (
      !force &&
      applied !== undefined &&
      Math.abs(applied - rate) < RATE_EPSILON
    ) {
      return;
    }
    rememberAppliedRate(ctx, rate);
    playback.setSpeed(rate);
  };

  const initial = ctx.stateStore.get().track;
  let lastVideoId = initial?.videoId ?? null;

  apply(readDefaultRate(ctx), true);

  return ctx.stateStore.subscribe((state) => {
    const videoId = state.track?.videoId ?? null;
    if (videoId === null || videoId === lastVideoId) {
      return;
    }
    lastVideoId = videoId;
    apply(readDefaultRate(ctx), false);
  });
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
  try {
    ctx.overlay("panel", {
      defaultPosition: DEFAULT_POSITION,
      height: PANEL_HEIGHT,
      html: renderSpeedPanelHtml({
        applied: readAppliedRate(ctx),
        defaultRate: readDefaultRate(ctx),
        playbackAvailable: ctx.playback !== undefined,
      }),
      width: PANEL_WIDTH,
    });
  } catch (error) {
    if (!isAlreadyOpen(error)) {
      throw error;
    }
  }
};

/** Startup: only a user who asked for the panel gets it. */
const overlay = (ctx: PluginContext): Promise<void> => {
  if (ctx.get<boolean>(AUTO_OPEN_PANEL_PATH) === true) {
    openPanel(ctx);
  }
  return Promise.resolve();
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
      [APPLIED_RATE_PATH]: z.number().min(MIN_RATE).max(MAX_RATE).optional(),
      [DEFAULT_RATE_PATH]: z
        .number()
        .min(MIN_RATE)
        .max(MAX_RATE)
        .default(DEFAULT_RATE),
    }),
  },
  description: "Sets playback speed from presets and on every track start.",
  id: "playback-speed",
  name: "Playback speed",
  openPanel,
  overlay,
  settings: {
    fields: [
      {
        key: DEFAULT_RATE_PATH,
        label: "Default playback speed",
        max: MAX_RATE,
        min: MIN_RATE,
        step: RATE_STEP,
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

// The panel's actions: the app hands one panel command to this handler.
export { SET_SPEED_ACTION } from "./commands";
export { handlePanelCommand };
