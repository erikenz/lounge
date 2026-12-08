/**
 * Volume helpers for the panel and its component.
 *
 * The level maths itself lives in `@lounge/plugin-kit` — one copy for every
 * plugin that shows or moves a 0..1 level — and is re-exported here so the panel,
 * the commands and the tests keep importing from one module. What stays local is
 * this plugin's step default.
 */
import { readStep as readConfiguredStep } from "@lounge/plugin-kit";
import type { PluginContext } from "@lounge/plugin-kit";

export {
  clampLevel,
  readVolume,
  roundLevel,
  VOLUME_EPSILON,
  writeVolume,
} from "@lounge/plugin-kit";

/** Panel step used when the plugin config holds no usable value. */
export const DEFAULT_STEP = 0.01;
/** Smallest step the panel and the settings UI offer. */
export const MIN_STEP = 0.001;
/** Largest step the settings UI offers (the slider itself takes up to 1). */
export const MAX_STEP = 0.1;

/** The configured step, falling back to {@link DEFAULT_STEP} when unusable. */
export const readStep = (ctx: PluginContext): number =>
  readConfiguredStep(ctx, DEFAULT_STEP);
