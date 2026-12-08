/**
 * The countdown itself: one deadline, one periodic check, one expiry callback.
 *
 * The clock and the scheduler are injected so this module has no opinion about
 * time: tests drive both, and the component takes the defaults (`Date.now`,
 * `setInterval`). State lives inside one countdown object per component, never at
 * module scope, so enabling the plugin twice cannot share a deadline.
 *
 * The no-clock rule elsewhere in the app is about the core resolver, which has to
 * be replayable; a timer is exactly the place where reading the wall clock is the
 * whole job.
 */
import type { PluginContext } from "@lounge/plugin-kit";

/** Shortest timer a panel button or a hand-written command may ask for. */
export const MIN_MINUTES = 1;
/** Longest timer: eight hours, past which a sleep timer is really a shutdown. */
export const MAX_MINUTES = 480;
/** Length the panel preselects when the config holds no usable default. */
export const DEFAULT_MINUTES = 30;
/** Plugin-config path holding that preselected length. */
export const DEFAULT_MINUTES_PATH = "defaultMinutes";
/**
 * Expiry check period.
 *
 * Half a second keeps the pause within half a second of the deadline while the
 * interval itself sleeps nearly all of the time.
 */
export const TICK_MS = 500;

/** Whether `value` is a timer length this plugin accepts. */
export const isValidMinutes = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= MIN_MINUTES &&
  value <= MAX_MINUTES;

/** Milliseconds a length in minutes covers. */
export const minutesToMs = (minutes: number): number => minutes * 60_000;

/** The configured default length, falling back to {@link DEFAULT_MINUTES}. */
export const readDefaultMinutes = (ctx: PluginContext): number => {
  const minutes = ctx.get<number>(DEFAULT_MINUTES_PATH);
  return isValidMinutes(minutes) ? minutes : DEFAULT_MINUTES;
};

/** Schedules the periodic check; the returned function cancels it. */
export type CountdownScheduler = (
  check: () => void,
  intervalMs: number
) => () => void;

export interface CountdownOptions {
  /** Millisecond clock; defaults to `Date.now`. */
  readonly now?: () => number;
  /** Periodic scheduler; defaults to `setInterval`. */
  readonly schedule?: CountdownScheduler;
  /** Runs once when the deadline is reached, after the countdown reset. */
  readonly onExpire: () => void;
}

/** One timer: start it, cancel it, ask how long is left, tear it down. */
export interface Countdown {
  /** Starts (or restarts) the timer for `minutes`; rejects a length out of range. */
  readonly start: (minutes: number) => void;
  /** Clears the deadline and stops the check; a no-op when idle. */
  readonly cancel: () => void;
  readonly isActive: () => boolean;
  /** Milliseconds left, `0` when idle or past the deadline. */
  readonly remainingMs: () => number;
  /** Same as {@link Countdown.cancel}: the countdown owns nothing else. */
  readonly dispose: () => void;
}

const scheduleWithInterval: CountdownScheduler = (check, intervalMs) => {
  const handle = setInterval(check, intervalMs);
  return () => {
    clearInterval(handle);
  };
};

export const createCountdown = (options: CountdownOptions): Countdown => {
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? scheduleWithInterval;
  let deadline: number | undefined;
  let stop: (() => void) | undefined;

  const clear = (): void => {
    stop?.();
    stop = undefined;
    deadline = undefined;
  };

  const check = (): void => {
    if (deadline === undefined || now() < deadline) {
      return;
    }
    // Reset first: the expiry callback may start the next timer from inside.
    clear();
    options.onExpire();
  };

  return {
    cancel: clear,
    dispose: clear,
    isActive: () => deadline !== undefined,
    remainingMs: () =>
      deadline === undefined ? 0 : Math.max(0, deadline - now()),
    start: (minutes) => {
      if (!isValidMinutes(minutes)) {
        throw new RangeError(
          `Sleep timer length must be ${MIN_MINUTES}..${MAX_MINUTES} minutes, got ${String(minutes)}`
        );
      }
      clear();
      deadline = now() + minutesToMs(minutes);
      stop = schedule(check, TICK_MS);
    },
  };
};
