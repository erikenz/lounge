import { z } from "zod";

/** Editable fields of the plugin configuration. */
export const NICKNAME_PATH = "nickname";
export const RELAY_URLS_PATH = "relayUrls";
export const TURN_URLS_PATH = "turnUrls";
export const TURN_USERNAME_PATH = "turnUsername";
export const TURN_CREDENTIAL_PATH = "turnCredential";

export const DEFAULT_NICKNAME = "Guest";
export const MAX_NICKNAME_LENGTH = 32;

export const configSchema = z.object({
  [NICKNAME_PATH]: z
    .string()
    .trim()
    .min(1)
    .max(MAX_NICKNAME_LENGTH)
    .default(DEFAULT_NICKNAME),
  [RELAY_URLS_PATH]: z.string().default(""),
  [TURN_URLS_PATH]: z.string().default(""),
  [TURN_USERNAME_PATH]: z.string().default(""),
  [TURN_CREDENTIAL_PATH]: z.string().default(""),
});

export type TogetherConfig = z.infer<typeof configSchema>;

export const DEFAULT_CONFIG: TogetherConfig = configSchema.parse({});

export interface ConfigReader {
  readonly get: (path: string) => unknown;
}

const readString = (
  ctx: ConfigReader,
  path: string,
  fallback: string
): string => {
  const value = ctx.get(path);
  return typeof value === "string" ? value : fallback;
};

export const readConfig = (ctx: ConfigReader): TogetherConfig => {
  const raw = {
    [NICKNAME_PATH]: readString(ctx, NICKNAME_PATH, DEFAULT_CONFIG.nickname),
    [RELAY_URLS_PATH]: readString(
      ctx,
      RELAY_URLS_PATH,
      DEFAULT_CONFIG.relayUrls
    ),
    [TURN_CREDENTIAL_PATH]: readString(
      ctx,
      TURN_CREDENTIAL_PATH,
      DEFAULT_CONFIG.turnCredential
    ),
    [TURN_URLS_PATH]: readString(ctx, TURN_URLS_PATH, DEFAULT_CONFIG.turnUrls),
    [TURN_USERNAME_PATH]: readString(
      ctx,
      TURN_USERNAME_PATH,
      DEFAULT_CONFIG.turnUsername
    ),
  };
  const parsed = configSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_CONFIG;
};

/** Splits a comma/whitespace-separated URL list and keeps only ws(s) URLs. */
export const parseUrlList = (value: string): readonly string[] =>
  value
    .split(/[\s,]+/u)
    .map((entry) => entry.trim())
    .filter((entry) => /^wss?:\/\/\S+$/iu.test(entry));

/** TURN server list built from the optional config fields. */
export interface TurnSettings {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

export const readTurnSettings = (
  config: TogetherConfig
): readonly TurnSettings[] => {
  const urls = config.turnUrls
    .split(/[\s,]+/u)
    .map((entry) => entry.trim())
    .filter((entry) => /^turns?:\S+$/iu.test(entry));
  if (urls.length === 0) {
    return [];
  }
  return [
    {
      urls,
      ...(config.turnUsername === "" ? {} : { username: config.turnUsername }),
      ...(config.turnCredential === ""
        ? {}
        : { credential: config.turnCredential }),
    },
  ];
};
