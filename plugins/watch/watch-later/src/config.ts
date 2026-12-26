/**
 * Config for `watch-later`: sync cadence, what the page shows and whether
 * metadata enrichment runs. The plugin's presence is the feature (runtime
 * enablement decides whether it runs).
 */
import { z } from "zod";

export const SYNC_ON_START_PATH = "syncOnStart";
export const SYNC_INTERVAL_PATH = "syncIntervalMinutes";
export const REQUESTS_PER_SECOND_PATH = "requestsPerSecond";
export const ENRICH_METADATA_PATH = "enrichMetadata";
export const SHOW_HOVER_BUTTON_PATH = "showHoverButton";
export const ENHANCE_PAGE_PATH = "enhancePage";
export const DIM_SAVED_PATH = "dimSaved";
export const SAVED_OPACITY_PATH = "savedOpacity";

export const SYNC_INTERVAL_OPTIONS = ["0", "15", "60", "360", "1440"] as const;
export type SyncIntervalOption = (typeof SYNC_INTERVAL_OPTIONS)[number];

export const SAVED_OPACITY_OPTIONS = [
  { level: "slight", value: "0.85" },
  { level: "medium", value: "0.7" },
  { level: "strong", value: "0.5" },
] as const;
export type SavedOpacityOption =
  (typeof SAVED_OPACITY_OPTIONS)[number]["value"];

export const configSchema = z.object({
  [SYNC_ON_START_PATH]: z.boolean().default(true),
  [SYNC_INTERVAL_PATH]: z.enum(SYNC_INTERVAL_OPTIONS).default("360"),
  [REQUESTS_PER_SECOND_PATH]: z.coerce.number().min(0).max(10).default(1),
  [ENRICH_METADATA_PATH]: z.boolean().default(true),
  [SHOW_HOVER_BUTTON_PATH]: z.boolean().default(true),
  [ENHANCE_PAGE_PATH]: z.boolean().default(true),
  [DIM_SAVED_PATH]: z.boolean().default(true),
  [SAVED_OPACITY_PATH]: z.enum(["0.85", "0.7", "0.5"]).default("0.7"),
});

export type WatchLaterConfig = z.infer<typeof configSchema>;

export const DEFAULT_CONFIG: WatchLaterConfig = configSchema.parse({});

export interface ConfigReader {
  readonly get: (path: string) => unknown;
}

export const readConfig = (ctx: ConfigReader): WatchLaterConfig => {
  const raw = {
    [DIM_SAVED_PATH]: ctx.get(DIM_SAVED_PATH) ?? DEFAULT_CONFIG.dimSaved,
    [ENHANCE_PAGE_PATH]:
      ctx.get(ENHANCE_PAGE_PATH) ?? DEFAULT_CONFIG.enhancePage,
    [ENRICH_METADATA_PATH]:
      ctx.get(ENRICH_METADATA_PATH) ?? DEFAULT_CONFIG.enrichMetadata,
    [REQUESTS_PER_SECOND_PATH]:
      ctx.get(REQUESTS_PER_SECOND_PATH) ?? DEFAULT_CONFIG.requestsPerSecond,
    [SAVED_OPACITY_PATH]:
      ctx.get(SAVED_OPACITY_PATH) ?? DEFAULT_CONFIG.savedOpacity,
    [SHOW_HOVER_BUTTON_PATH]:
      ctx.get(SHOW_HOVER_BUTTON_PATH) ?? DEFAULT_CONFIG.showHoverButton,
    [SYNC_INTERVAL_PATH]:
      ctx.get(SYNC_INTERVAL_PATH) ?? DEFAULT_CONFIG.syncIntervalMinutes,
    [SYNC_ON_START_PATH]:
      ctx.get(SYNC_ON_START_PATH) ?? DEFAULT_CONFIG.syncOnStart,
  };
  const parsed = configSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_CONFIG;
};
