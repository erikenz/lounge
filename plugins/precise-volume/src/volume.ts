/**
 * Volume helpers for the panel and its component.
 *
 * {@link writeVolume} is the documented writer path: the playback slice is
 * replaced, never mutated, so the store stays the single source of truth and the
 * app can forward the change to the page's `<video>` element.
 */
import type { PluginContext } from "@lounge/plugin-kit";

/** Panel step used when the plugin config holds no usable value. */
export const DEFAULT_STEP = 0.01;
/** Smallest step the panel and the settings UI offer. */
export const MIN_STEP = 0.001;
/** Largest step the settings UI offers (the slider itself takes up to 1). */
export const MAX_STEP = 0.1;
/** A smaller change is noise: slider echoes and media rounding. */
export const VOLUME_EPSILON = 0.001;

/** Config decimals kept for the last known level (matches the panel step). */
const STORED_DECIMALS = 2;

/** Any input becomes a usable 0..1 level; `NaN`/`Infinity` count as silence. */
export const clampLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

/** Rounds to the precision the panel can actually display. */
export const roundLevel = (value: number): number => {
  const factor = 10 ** STORED_DECIMALS;
  return Math.round(clampLevel(value) * factor) / factor;
};

/** The live level, as the core reports it. */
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
