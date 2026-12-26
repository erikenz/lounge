/**
 * Config for `gestures`: which right-button gestures are active and how
 * sensitive each one is. The schema defaults are what the settings dialog shows
 * before the user edits anything.
 */
import { z } from "zod";

export const VOLUME_PATH = "volume";
export const SEEK_PATH = "seek";
export const SPEED_PATH = "speed";
export const WHEEL_VOLUME_PATH = "wheelVolume";
export const VOLUME_PER_100PX_PATH = "volumePer100Px";
export const SEEK_SECONDS_PER_100PX_PATH = "seekSecondsPer100Px";
export const SPEED_PER_100PX_PATH = "speedPer100Px";
export const WHEEL_VOLUME_STEP_PATH = "wheelVolumeStep";

export const configSchema = z.object({
  [SEEK_PATH]: z.boolean().default(true),
  [SEEK_SECONDS_PER_100PX_PATH]: z.number().positive().default(30),
  [SPEED_PATH]: z.boolean().default(true),
  [SPEED_PER_100PX_PATH]: z.number().positive().default(0.5),
  [VOLUME_PATH]: z.boolean().default(true),
  [VOLUME_PER_100PX_PATH]: z.number().positive().default(25),
  [WHEEL_VOLUME_PATH]: z.boolean().default(true),
  [WHEEL_VOLUME_STEP_PATH]: z.number().positive().default(5),
});

export type GesturesConfig = z.infer<typeof configSchema>;

export const DEFAULT_CONFIG: GesturesConfig = configSchema.parse({});

export interface ConfigReader {
  readonly get: (path: string) => unknown;
}

const readBoolean = (
  ctx: ConfigReader,
  path: string,
  fallback: boolean
): boolean => {
  const value = ctx.get(path);
  return typeof value === "boolean" ? value : fallback;
};

const readPositive = (
  ctx: ConfigReader,
  path: string,
  fallback: number
): number => {
  const value = ctx.get(path);
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
};

/** Reads the config with defaults applied, tolerating a hand-edited file. */
export const readConfig = (ctx: ConfigReader): GesturesConfig => ({
  [SEEK_PATH]: readBoolean(ctx, SEEK_PATH, DEFAULT_CONFIG.seek),
  [SEEK_SECONDS_PER_100PX_PATH]: readPositive(
    ctx,
    SEEK_SECONDS_PER_100PX_PATH,
    DEFAULT_CONFIG.seekSecondsPer100Px
  ),
  [SPEED_PATH]: readBoolean(ctx, SPEED_PATH, DEFAULT_CONFIG.speed),
  [SPEED_PER_100PX_PATH]: readPositive(
    ctx,
    SPEED_PER_100PX_PATH,
    DEFAULT_CONFIG.speedPer100Px
  ),
  [VOLUME_PATH]: readBoolean(ctx, VOLUME_PATH, DEFAULT_CONFIG.volume),
  [VOLUME_PER_100PX_PATH]: readPositive(
    ctx,
    VOLUME_PER_100PX_PATH,
    DEFAULT_CONFIG.volumePer100Px
  ),
  [WHEEL_VOLUME_PATH]: readBoolean(
    ctx,
    WHEEL_VOLUME_PATH,
    DEFAULT_CONFIG.wheelVolume
  ),
  [WHEEL_VOLUME_STEP_PATH]: readPositive(
    ctx,
    WHEEL_VOLUME_STEP_PATH,
    DEFAULT_CONFIG.wheelVolumeStep
  ),
});
