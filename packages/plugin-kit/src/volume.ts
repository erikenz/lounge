/**
 * Volume helpers for every plugin that shows or moves a 0..1 level.
 *
 * One copy lives here because the plugins disagreed nothing: `precise-volume` and
 * `volume-step` had identical clamp/round/read/write code, so a rounding fix in
 * one would have missed the other. {@link writeVolume} is the documented writer
 * path — the playback slice is replaced, never mutated, so the store stays the
 * single source of truth and the app can forward the change to the page's
 * `<video>` element.
 */
import type { PluginContext } from "./types";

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

/**
 * The configured step, falling back to `fallback` when unusable.
 *
 * The fallback is the caller's: each plugin offers its own default step, so it
 * stays in the plugin even though the read does not.
 */
export const readStep = (ctx: PluginContext, fallback: number): number => {
  const step = ctx.get<number>("step");
  if (typeof step !== "number" || !Number.isFinite(step) || step <= 0) {
    return fallback;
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
