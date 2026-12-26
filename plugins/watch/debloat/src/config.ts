/**
 * Config for `debloat`: today the only switch is the Shorts shelf, off by
 * default? No — the plugin itself starts disabled, and once enabled hiding the
 * shelf is the default intent until the user turns it off.
 */
import { z } from "zod";

export const HIDE_SHORTS_SHELF_PATH = "hideShortsShelf";

export const configSchema = z.object({
  [HIDE_SHORTS_SHELF_PATH]: z.boolean().default(true),
});

export type DebloatConfig = z.infer<typeof configSchema>;

export const DEFAULT_CONFIG: DebloatConfig = configSchema.parse({});

export interface ConfigReader {
  readonly get: (path: string) => unknown;
}

export const readConfig = (ctx: ConfigReader): DebloatConfig => {
  const stored = ctx.get(HIDE_SHORTS_SHELF_PATH);
  return {
    [HIDE_SHORTS_SHELF_PATH]:
      typeof stored === "boolean" ? stored : DEFAULT_CONFIG.hideShortsShelf,
  };
};
