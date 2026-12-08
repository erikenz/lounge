/**
 * `sleep-timer`: a countdown that pauses playback at zero.
 *
 * The component owns the deadline and the interval; the panel only asks for a
 * length. Expiry goes through the app's transport seam, which is optional by
 * contract — a host without one still runs the timer (the panel closes the loop
 * on its own readout) but nothing can pause, and the component says so once at
 * enable instead of once per timer.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { z } from "zod";

import { CANCEL_ACTION, subscribeToCommands } from "./commands";
import { renderSleepTimerPanelHtml } from "./panel";
import {
  createCountdown,
  DEFAULT_MINUTES,
  DEFAULT_MINUTES_PATH,
  MAX_MINUTES,
  MIN_MINUTES,
  readDefaultMinutes,
} from "./timer";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 150;
/** Right column, under the lyrics panel: out of the way of playback controls. */
const DEFAULT_POSITION = { x: 1440, y: 600 } as const;

const component = (ctx: PluginContext): PluginDisposer => {
  const { transport } = ctx;

  if (transport === undefined) {
    console.warn(
      "[sleep-timer] host has no transport seam; the timer counts down but cannot pause playback"
    );
  }

  const countdown = createCountdown({
    onExpire: () => {
      transport?.send("pause");
    },
  });

  const release = subscribeToCommands(ctx, (command) => {
    if (command.action === CANCEL_ACTION) {
      countdown.cancel();
      return;
    }
    // Lengths are validated by the command handler; `start` re-checks.
    countdown.start(command.minutes);
  });

  // The runtime closes the overlay window itself; the interval and the
  // subscription are ours to release.
  return () => {
    release();
    countdown.dispose();
  };
};

const overlay = (ctx: PluginContext): Promise<void> => {
  ctx.overlay("panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderSleepTimerPanelHtml({
      defaultMinutes: readDefaultMinutes(ctx),
      transportAvailable: ctx.transport !== undefined,
    }),
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      [DEFAULT_MINUTES_PATH]: z
        .number()
        .min(MIN_MINUTES)
        .max(MAX_MINUTES)
        .default(DEFAULT_MINUTES),
    }),
  },
  description: "Counts down and pauses playback when the timer reaches zero.",
  id: "sleep-timer",
  name: "Sleep timer",
  overlay,
  settings: {
    fields: [
      {
        key: DEFAULT_MINUTES_PATH,
        label: "Default timer length (minutes)",
        max: MAX_MINUTES,
        min: MIN_MINUTES,
        step: 1,
        type: "number",
      },
    ],
  },
};

export default plugin;

// The panel's only write path: the app hands one panel command to this handler.
export { CANCEL_ACTION, handlePanelCommand, START_ACTION } from "./commands";
