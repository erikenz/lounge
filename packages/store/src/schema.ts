/**
 * Root config schema.
 *
 * `version` is the schema version of the FILE, not of any plugin. Per-plugin
 * data lives opaquely under `plugins` and is validated by its owner on demand
 * (`getPluginConfig(id, schema)`), so adding a plugin never touches this file.
 */
import { z } from "zod";

/** Version of the on-disk config document this package writes. */
export const CONFIG_VERSION = 1;

/** Any value that survives a JSON round-trip. */
export type JsonValue =
  | boolean
  | null
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Default output volume (0..1), conservative on first launch. */
export const DEFAULT_VOLUME = 0.8;

export const windowStateSchema = z.object({
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  maximized: z.boolean().optional(),
});

export type WindowState = z.infer<typeof windowStateSchema>;

const pluginsSchema = z.record(z.string(), z.unknown());
export const configSchema = z.object({
  version: z.number().int().positive().default(CONFIG_VERSION),
  window: windowStateSchema.default({}),
  volume: z.number().min(0).max(1).default(DEFAULT_VOLUME),
  plugins: pluginsSchema.default({}),
});

export type LoungeConfig = z.infer<typeof configSchema>;

/** A caller-supplied root schema (e.g. `configSchema.extend({ ... })`). */
export type ConfigSchema = z.ZodType<LoungeConfig, unknown>;

/** A fresh defaults object; callers own the returned value. */
export const createDefaultConfig = (): LoungeConfig => ({
  version: CONFIG_VERSION,
  window: {},
  volume: DEFAULT_VOLUME,
  plugins: {},
});
