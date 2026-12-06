/**
 * Fixed-step volume nudges.
 *
 * Everything goes through the store's writer, so the app can forward the new
 * level to the page's `<video>` element exactly like any other volume change.
 */
import type { PluginContext } from "@lounge/plugin-kit";

/** Step used when the plugin config holds no usable value. */
export const DEFAULT_STEP = 0.05;
/** Smallest step the settings UI offers; the schema floor stays lower for hand edits. */
export const MIN_STEP = 0.01;
/** Largest step the settings UI offers. */
export const MAX_STEP = 0.5;
/** A smaller change is noise: slider echoes and media rounding. */
export const VOLUME_EPSILON = 0.001;
/** Config decimals kept for the last known level. */
const STORED_DECIMALS = 2;

/** Which way a button moves the level. */
export type VolumeDirection = -1 | 1;

export const clampLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

export const roundLevel = (value: number): number => {
  const factor = 10 ** STORED_DECIMALS;
  return Math.round(clampLevel(value) * factor) / factor;
};

export const readVolume = (ctx: PluginContext): number =>
  clampLevel(ctx.stateStore.get().playback.volume);

/** The configured step, falling back to {@link DEFAULT_STEP} when unusable. */
export const readStep = (ctx: PluginContext): number => {
  const step = ctx.get<number>("step");
  if (typeof step !== "number" || !Number.isFinite(step) || step <= 0) {
    return DEFAULT_STEP;
  }
  return Math.min(1, step);
};

/** Writes one level through the store's writer seam; returns what was applied. */
export const writeVolume = (ctx: PluginContext, value: number): number => {
  const volume = clampLevel(value);
  const { playback } = ctx.stateStore.get();
  ctx.stateStore.update({ playback: { ...playback, volume } });
  return volume;
};

/**
 * One nudge, clamped to 0..1.
 *
 * Returns the level that is in the store afterwards, which is also what the panel
 * shows: pressing `+` at 0.98 with a 0.05 step lands on 1, not on 1.03.
 */
export const stepVolume = (
  ctx: PluginContext,
  direction: VolumeDirection
): number => writeVolume(ctx, readVolume(ctx) + direction * readStep(ctx));
