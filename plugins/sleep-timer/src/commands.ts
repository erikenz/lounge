/**
 * Panel commands for `sleep-timer`.
 *
 * A preset button asks for one length, the cancel button forgets it. The
 * dispatch half of this module runs in main with the plugin's context, but the
 * deadline and its interval belong to the component, so the two meet through a
 * subscription instead of shared timer state: the handler validates and
 * publishes, the component applies. The panel therefore cannot hold a second
 * deadline that disagrees with the one that actually pauses playback.
 *
 * Subscriptions are keyed by the context the component was enabled with, so a
 * command reaches exactly the component it was aimed at and nothing else.
 *
 * A command only ever arrives while the plugin is enabled (the main-process
 * dispatcher rejects an id that is not running), so a subscriber is present
 * whenever a panel exists.
 */
import type { PanelCommandHandler, PluginContext } from "@lounge/plugin-kit";
import { rejectPanelCommand } from "@lounge/plugin-kit";

import { isValidMinutes, MAX_MINUTES, MIN_MINUTES } from "./timer";

/** Command a preset button sends; `value` is the requested length in minutes. */
export const START_ACTION = "start";
/** Command the cancel button sends; it carries no value. */
export const CANCEL_ACTION = "cancel";

/** One validated command, in the shape the component applies it. */
export type SleepTimerCommand =
  | { readonly action: typeof START_ACTION; readonly minutes: number }
  | { readonly action: typeof CANCEL_ACTION };

type CommandListener = (command: SleepTimerCommand) => void;

/** The live component per enabled context; empty when the plugin is disabled. */
const subscribers = new Map<PluginContext, Set<CommandListener>>();

/** Subscribes the component's command handler; returns its release. */
export const subscribeToCommands = (
  ctx: PluginContext,
  listener: CommandListener
): (() => void) => {
  const existing = subscribers.get(ctx) ?? new Set<CommandListener>();
  subscribers.set(ctx, existing);
  existing.add(listener);

  return () => {
    existing.delete(listener);
    if (existing.size === 0) {
      subscribers.delete(ctx);
    }
  };
};

const publish = (ctx: PluginContext, command: SleepTimerCommand): void => {
  // Snapshot: a listener may unsubscribe while it handles the command.
  const current = [...(subscribers.get(ctx) ?? [])];
  for (const listener of current) {
    listener(command);
  }
};

/** The length the value names, or a rejection. */
const toMinutes = (action: string, value: unknown): number => {
  if (!isValidMinutes(value)) {
    return rejectPanelCommand(
      action,
      `value must be ${MIN_MINUTES}..${MAX_MINUTES} minutes`
    );
  }
  return value;
};

export const handlePanelCommand: PanelCommandHandler = (ctx, action, value) => {
  if (action === CANCEL_ACTION) {
    publish(ctx, { action: CANCEL_ACTION });
    return;
  }
  if (action !== START_ACTION) {
    rejectPanelCommand(action, "unknown action");
  }
  publish(ctx, { action: START_ACTION, minutes: toMinutes(action, value) });
};
