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
  PanelCommandHandler,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { openOrFocus } from "@lounge/plugin-kit";
import { z } from "zod";

import {
  CANCEL_ACTION,
  handlePanelCommand as publishPanelCommand,
  subscribeToCommands,
} from "./commands";
import { renderSleepTimerPanelHtml } from "./panel";
import {
  renderSleepTimerScript,
  renderSleepTimerTeardownScript,
} from "./script";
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
/** Panel command that opens this plugin's own panel. */
export const OPEN_PANEL_ACTION = "open-panel";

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

  const { inject } = ctx;
  const pushScript = (): void => {
    if (inject !== undefined) {
      void inject.page(
        renderSleepTimerScript({
          defaultMinutes: readDefaultMinutes(ctx),
          maxMinutes: MAX_MINUTES,
          minMinutes: MIN_MINUTES,
        })
      );
    }
  };
  pushScript();
  const unsubscribeConfig = ctx.onConfigChange(pushScript);

  // The runtime closes the overlay window itself; the interval, script and the
  // subscription are ours to release.
  return () => {
    release();
    unsubscribeConfig();
    countdown.dispose();
    if (inject !== undefined) {
      void inject.page(renderSleepTimerTeardownScript());
    }
  };
};

/**
 * Opens the panel window — the one place this plugin creates one. A request
 * while it is already open is not an error (see `openOrFocus`).
 */
const openPanel = (ctx: PluginContext): void => {
  openOrFocus(ctx, "panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderSleepTimerPanelHtml({
      defaultMinutes: readDefaultMinutes(ctx),
      transportAvailable: ctx.transport !== undefined,
    }),
    width: PANEL_WIDTH,
  });
};

/**
 * The panel's commands, plus the one action that needs the window itself.
 *
 * `open-panel` is handled here, not in `commands.ts`, because opening the window
 * is this module's concern; the timer actions belong to the publish path the
 * component listens to.
 */
const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action === OPEN_PANEL_ACTION) {
    openPanel(ctx);
    return;
  }
  publishPanelCommand(ctx, action, value);
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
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
  handlePanelCommand,
  id: "sleep-timer",
  openPanel,
  name: "Sleep timer",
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
