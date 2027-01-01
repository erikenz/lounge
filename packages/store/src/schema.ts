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

/** UI language tag the app falls back to before the user picks one. */
export const DEFAULT_LANGUAGE = "en";

/**
 * Whether the music window hides its menu bar until Alt is pressed.
 *
 * Off by default: the menu is the app's only surface for Settings, About and
 * quitting, so it starts visible and hiding it is an opt-in preference.
 */
export const DEFAULT_MENU_AUTO_HIDE = false;

export const menuSchema = z.object({
  autoHide: z.boolean().default(DEFAULT_MENU_AUTO_HIDE),
});

/**
 * Built-in versus custom (`theme.json`) look, and the light/dark preference.
 *
 * Custom theming defaults on so an existing `theme.json` keeps applying until
 * the user explicitly turns it off. `"system"` follows the OS colour scheme;
 * the explicit modes override it.
 */
export const THEME_MODE_VALUES = ["system", "dark", "light"] as const;

export const themeModePreferenceSchema = z.enum(THEME_MODE_VALUES);

export type ThemeModePreference = z.infer<typeof themeModePreferenceSchema>;

export const DEFAULT_CUSTOM_THEME = true;
export const DEFAULT_THEME_MODE: ThemeModePreference = "system";

export const appearanceSchema = z.object({
  customTheme: z.boolean().default(DEFAULT_CUSTOM_THEME),
  mode: themeModePreferenceSchema.default(DEFAULT_THEME_MODE),
});

export type AppearanceConfig = z.infer<typeof appearanceSchema>;

/**
 * Preferred UI language, as a BCP 47 tag (`"en"`, `"es"`).
 *
 * Stored as a plain non-empty string because the store is shared by every app and
 * does not own the supported-language list; an app resolves an unsupported tag to
 * its fallback instead of the store rejecting a document the user can still open.
 */
export const languageSchema = z.string().min(1).default(DEFAULT_LANGUAGE);

export type MenuConfig = z.infer<typeof menuSchema>;

/**
 * Whether the app reopens the last page the window was on at the next start.
 *
 * Off by default: remembering the page writes the visited URL to the config
 * file, so it is an opt-in preference. Window geometry and settings are always
 * persisted regardless of this flag.
 */
export const DEFAULT_RESUME_ON_START = false;

export const resumeSchema = z.object({
  enabled: z.boolean().default(DEFAULT_RESUME_ON_START),
  lastUrl: z.string().min(1).optional(),
});

export type ResumeConfig = z.infer<typeof resumeSchema>;

/**
 * Whether a packaged build checks GitHub Releases for a newer version on start.
 *
 * On by default: an update the user has to remember to look for is an update
 * that does not arrive. It is a setting because a check is the app's only
 * network request that is not the music page's own — a user on a metered
 * connection, or one who simply does not want it, can turn it off. Nothing is
 * downloaded or installed without the user's click.
 */
export const DEFAULT_CHECK_ON_START = true;

export const updatesSchema = z.object({
  checkOnStart: z.boolean().default(DEFAULT_CHECK_ON_START),
});

export type UpdatesConfig = z.infer<typeof updatesSchema>;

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
  // Added after the file format shipped: a stored document that predates this
  // key parses to the default, so no migration step is needed.
  updates: updatesSchema.default({ checkOnStart: DEFAULT_CHECK_ON_START }),
  menu: menuSchema.default({ autoHide: DEFAULT_MENU_AUTO_HIDE }),
  resume: resumeSchema.default({ enabled: DEFAULT_RESUME_ON_START }),
  appearance: appearanceSchema.default({
    customTheme: DEFAULT_CUSTOM_THEME,
    mode: DEFAULT_THEME_MODE,
  }),
  language: languageSchema,
});

export type LoungeConfig = z.infer<typeof configSchema>;

/** A caller-supplied root schema (e.g. `configSchema.extend({ ... })`). */
export type ConfigSchema = z.ZodType<LoungeConfig>;

/** A fresh defaults object; callers own the returned value. */
export const createDefaultConfig = (): LoungeConfig => ({
  version: CONFIG_VERSION,
  window: {},
  volume: DEFAULT_VOLUME,
  plugins: {},
  updates: { checkOnStart: DEFAULT_CHECK_ON_START },
  menu: { autoHide: DEFAULT_MENU_AUTO_HIDE },
  resume: { enabled: DEFAULT_RESUME_ON_START },
  appearance: {
    customTheme: DEFAULT_CUSTOM_THEME,
    mode: DEFAULT_THEME_MODE,
  },
  language: DEFAULT_LANGUAGE,
});
