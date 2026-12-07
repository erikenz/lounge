/**
 * Playback-rate rules and the config slice that remembers the applied rate.
 *
 * The range mirrors `HTMLMediaElement.playbackRate`, which clamps outside
 * 0.25..4 on its own; the app's wire schema refuses it sooner, so a rate that
 * leaves this module is always one the element can take.
 *
 * `rate` is the last rate this plugin applied — bookkeeping, not a setting. It is
 * what lets a track start skip a command for a rate that is already in place
 * (the panel's preset survives until the next track, so re-sending it on every
 * start would be pure noise), and it is shared between the component and the
 * panel's command handler because both run against the same context.
 */
import type { PluginContext } from "@lounge/plugin-kit";

export const DEFAULT_RATE_PATH = "defaultRate";
export const APPLIED_RATE_PATH = "rate";

export const MIN_RATE = 0.25;
export const MAX_RATE = 4;
export const RATE_STEP = 0.05;
export const DEFAULT_RATE = 1;

/** Rates the panel offers as one-press presets. */
export const PRESET_RATES: readonly number[] = [0.75, 1, 1.25, 1.5, 2];

/** A rate the element (and the wire schema) accepts. */
export const isRate = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= MIN_RATE &&
  value <= MAX_RATE;

export const clampRate = (value: number): number => {
  if (!Number.isFinite(value)) {
    return DEFAULT_RATE;
  }
  return Math.min(MAX_RATE, Math.max(MIN_RATE, value));
};

/** The configured default rate, falling back to 1x on junk. */
export const readDefaultRate = (ctx: PluginContext): number => {
  const stored = ctx.get<unknown>(DEFAULT_RATE_PATH);
  return isRate(stored) ? stored : DEFAULT_RATE;
};

/** The rate this plugin last applied, or `undefined` when it never did. */
export const readAppliedRate = (ctx: PluginContext): number | undefined => {
  const stored = ctx.get<unknown>(APPLIED_RATE_PATH);
  return isRate(stored) ? stored : undefined;
};

/** Remembers one applied rate; the only write path for {@link APPLIED_RATE_PATH}. */
export const rememberAppliedRate = (ctx: PluginContext, rate: number): void => {
  ctx.set(APPLIED_RATE_PATH, clampRate(rate));
};

/** `1.5` renders as `1.5×`, `1` as `1×`. */
export const formatRate = (rate: number): string =>
  `${Number.isInteger(rate) ? rate.toFixed(0) : String(rate)}×`;
