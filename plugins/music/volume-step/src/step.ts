/**
 * Fixed-step volume nudges.
 *
 * Everything goes through the store's writer, so the app can forward the new
 * level to the page's `<video>` element exactly like any other volume change. The
 * level maths lives in `@lounge/plugin-kit` — one copy for every plugin that
 * moves a 0..1 level — and is re-exported here so the panel, the commands and the
 * tests keep importing from one module. What stays local is this plugin's step
 * range and the nudge itself.
 */
import {
  readStep as readConfiguredStep,
  readVolume,
  writeVolume,
} from "@lounge/plugin-kit";
import type { PluginContext } from "@lounge/plugin-kit";

export {
  clampLevel,
  readVolume,
  roundLevel,
  VOLUME_EPSILON,
  writeVolume,
} from "@lounge/plugin-kit";

/** Step used when the plugin config holds no usable value. */
export const DEFAULT_STEP = 0.05;
/** Smallest step the settings UI offers; the schema floor stays lower for hand edits. */
export const MIN_STEP = 0.01;
/** Largest step the settings UI offers. */
export const MAX_STEP = 0.5;

/** Which way a button moves the level. */
export type VolumeDirection = -1 | 1;

/** The configured step, falling back to {@link DEFAULT_STEP} when unusable. */
export const readStep = (ctx: PluginContext): number =>
  readConfiguredStep(ctx, DEFAULT_STEP);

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
