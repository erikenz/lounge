/**
 * Config for `dim-viewed`: one attenuation level, matching the three presets
 * Watchdeck's menu offered. The schema's default is the middle level.
 */
import { z } from "zod";

export const LEVEL_PATH = "level";

export const DIM_LEVELS = ["slight", "medium", "strong"] as const;
export type DimLevel = (typeof DIM_LEVELS)[number];

export const LEVEL_OPACITY: Readonly<Record<DimLevel, number>> = {
  medium: 0.45,
  slight: 0.7,
  strong: 0.25,
};

export const DEFAULT_LEVEL: DimLevel = "medium";

export const configSchema = z.object({
  [LEVEL_PATH]: z.enum(DIM_LEVELS).default(DEFAULT_LEVEL),
});

export type DimViewedConfig = z.infer<typeof configSchema>;

export const DEFAULT_CONFIG: DimViewedConfig = configSchema.parse({});

export interface ConfigReader {
  readonly get: (path: string) => unknown;
}

export const isDimLevel = (value: unknown): value is DimLevel =>
  typeof value === "string" && DIM_LEVELS.some((level) => level === value);

export const readLevel = (ctx: ConfigReader): DimLevel => {
  const stored = ctx.get(LEVEL_PATH);
  return isDimLevel(stored) ? stored : DEFAULT_LEVEL;
};

export interface DimViewedReadConfig {
  readonly level: DimLevel;
  readonly opacity: number;
}

export const readConfig = (ctx: ConfigReader): DimViewedReadConfig => {
  const level = readLevel(ctx);
  return { level, opacity: LEVEL_OPACITY[level] };
};
