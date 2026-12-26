/**
 * Config for `disable-autoplay`: three guard rules plus the session cap.
 *
 * The plugin's presence is the feature (the runtime's enabled list decides
 * whether it runs), so there is no second `enabled` switch in the schema.
 */
import { z } from "zod";

export const APPLY_ONCE_PATH = "applyOnce";
export const BLOCK_ON_LOAD_PATH = "blockOnLoad";
export const BLOCK_ON_NAVIGATION_PATH = "blockOnNavigation";
export const ENFORCE_AUTONAV_PATH = "enforceAutonav";

export const configSchema = z.object({
  [APPLY_ONCE_PATH]: z.boolean().default(false),
  [BLOCK_ON_LOAD_PATH]: z.boolean().default(true),
  [BLOCK_ON_NAVIGATION_PATH]: z.boolean().default(true),
  [ENFORCE_AUTONAV_PATH]: z.boolean().default(true),
});

export type DisableAutoplayConfig = z.infer<typeof configSchema>;

export const DEFAULT_CONFIG: DisableAutoplayConfig = configSchema.parse({});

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

/** Reads the config with defaults applied, tolerating a hand-edited file. */
export const readConfig = (ctx: ConfigReader): DisableAutoplayConfig => ({
  [APPLY_ONCE_PATH]: readBoolean(
    ctx,
    APPLY_ONCE_PATH,
    DEFAULT_CONFIG.applyOnce
  ),
  [BLOCK_ON_LOAD_PATH]: readBoolean(
    ctx,
    BLOCK_ON_LOAD_PATH,
    DEFAULT_CONFIG.blockOnLoad
  ),
  [BLOCK_ON_NAVIGATION_PATH]: readBoolean(
    ctx,
    BLOCK_ON_NAVIGATION_PATH,
    DEFAULT_CONFIG.blockOnNavigation
  ),
  [ENFORCE_AUTONAV_PATH]: readBoolean(
    ctx,
    ENFORCE_AUTONAV_PATH,
    DEFAULT_CONFIG.enforceAutonav
  ),
});
