import { z } from "zod";

export const MODE_PATH = "mode";
export const CONSENT_PATH = "consentGiven";
export const API_URL_PATH = "apiURL";
export const CATEGORIES_PATH = "categories";

export const SPONSORBLOCK_MODES = ["extension", "native"] as const;
export type SponsorBlockMode = (typeof SPONSORBLOCK_MODES)[number];

export const SPONSORBLOCK_CATEGORIES = [
  "sponsor",
  "intro",
  "outro",
  "interaction",
  "selfpromo",
  "music_offtopic",
] as const;
export type SponsorBlockCategory = (typeof SPONSORBLOCK_CATEGORIES)[number];

export const DEFAULT_API_URL = "https://sponsor.ajay.app";

export const configSchema = z.object({
  [MODE_PATH]: z.enum(SPONSORBLOCK_MODES).default("extension"),
  [CONSENT_PATH]: z.boolean().default(false),
  [API_URL_PATH]: z
    .url()
    .refine((value) => /^https?:\/\//u.test(value))
    .default(DEFAULT_API_URL),
  [CATEGORIES_PATH]: z
    .array(z.enum(SPONSORBLOCK_CATEGORIES))
    .default([...SPONSORBLOCK_CATEGORIES]),
});

export type SponsorBlockConfig = z.infer<typeof configSchema>;
export const DEFAULT_CONFIG: SponsorBlockConfig = configSchema.parse({});

export interface ConfigReader {
  readonly get: (path: string) => unknown;
}

export const readConfig = (ctx: ConfigReader): SponsorBlockConfig => {
  const raw = {
    [API_URL_PATH]: ctx.get(API_URL_PATH) ?? DEFAULT_CONFIG.apiURL,
    [CATEGORIES_PATH]: ctx.get(CATEGORIES_PATH) ?? DEFAULT_CONFIG.categories,
    [CONSENT_PATH]: ctx.get(CONSENT_PATH) ?? DEFAULT_CONFIG.consentGiven,
    [MODE_PATH]: ctx.get(MODE_PATH) ?? DEFAULT_CONFIG.mode,
  };
  const parsed = configSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_CONFIG;
};
