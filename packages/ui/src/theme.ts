/**
 * The app theme model: a generic, platform-independent palette that overrides
 * both the design system's tokens (`--lounge-theme-*`) and the host page's
 * YouTube / YouTube Music variables.
 *
 * A theme is a JSON document (`theme.json` in the app's user-data directory):
 *
 *   {
 *     "mode": "dark",
 *     "colors": {
 *       "background": "#1a1b26",
 *       "foreground": "#a9b1d6",
 *       "card": "#24283b",
 *       "primary": "#7aa2f7",
 *       "radius": "8px"
 *     }
 *   }
 *
 * A document may also carry a portable terminal-style `palette` block (or both
 * blocks; `colors` wins on conflicts):
 *
 *   {
 *     "mode": "dark",
 *     "palette": {
 *       "background": "#1a1b26",
 *       "foreground": "#c0caf5",
 *       "accent": "#7aa2f7",
 *       "selection": "#292e42",
 *       "muted": "#414868",
 *       "lighter-background": "#24283b",
 *       "red": "#f7768e",
 *       "green": "#9ece6a",
 *       "yellow": "#e0af68",
 *       "blue": "#7aa2f7",
 *       "magenta": "#ad8ee6",
 *       "cyan": "#449dab"
 *     }
 *   }
 *
 * Missing tokens are derived from `background`, `foreground` and `primary`, so
 * a theme may provide only a handful of colors. Anything provided is written to
 * the document root and the page-level mapping turns those variables into
 * YouTube Music's `--ytmusic-*` / `--yt-spec-*` tokens.
 */
export type ThemeMode = "dark" | "light";
export type ThemeModePreference = ThemeMode | "system";
export type ThemeSource = "default" | "file";

/** The payload pushed over IPC and applied to every app document. */
export interface LoungeThemeState {
  readonly mode: ThemeMode;
  readonly source: ThemeSource;
  readonly variables: Readonly<Record<string, string>>;
}

/** Prefix every theme override carries; keeps them clear of page tokens. */
export const THEME_VARIABLE_PREFIX = "--lounge-theme-";

/** The built-in look: no overrides, so the stylesheet's defaults win. */
export const DEFAULT_THEME_STATE: LoungeThemeState = Object.freeze({
  mode: "dark",
  source: "default",
  variables: Object.freeze({}),
});

type ColorMap = Readonly<Record<string, string>>;
type ThemeJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly ThemeJsonValue[]
  | ThemeJsonObject;

interface ThemeJsonObject {
  readonly [key: string]: ThemeJsonValue;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/iu;
const COLOR_VALUE = /^[A-Za-z0-9#(),._%/+\- ]{1,200}$/u;
const TOKEN_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const TOKEN_ALIASES: Readonly<Record<string, string>> = {
  base: "background",
  surface: "card",
  "surface-raised": "card",
  text: "foreground",
};

const normalizeKey = (key: string): string =>
  key
    .trim()
    .replaceAll(/(?<lower>[a-z0-9])(?<upper>[A-Z])/gu, "$<lower>-$<upper>")
    .replaceAll("_", "-")
    .toLowerCase();

const normalizeTokenName = (key: string): string | undefined => {
  let name = key.trim();
  if (name.startsWith(THEME_VARIABLE_PREFIX)) {
    name = name.slice(THEME_VARIABLE_PREFIX.length);
  }
  name = normalizeKey(name);
  name = TOKEN_ALIASES[name] ?? name;
  return TOKEN_NAME.test(name) ? name : undefined;
};

const normalizeHex = (value: string | undefined): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  if (/^#[0-9a-f]{3}$/iu.test(trimmed)) {
    const [red, green, blue] = trimmed.slice(1);
    const expanded = `#${red}${red}${green}${green}${blue}${blue}`;
    return HEX_COLOR.test(expanded) ? expanded.toLowerCase() : undefined;
  }
  return HEX_COLOR.test(trimmed) ? trimmed.toLowerCase() : undefined;
};

const toRgb = (hex: string): readonly [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

const mix = (from: string, to: string, amount: number): string => {
  const [fromR, fromG, fromB] = toRgb(from);
  const [toR, toG, toB] = toRgb(to);
  const clamp = Math.min(1, Math.max(0, amount));
  const channel = (start: number, end: number): number =>
    Math.round(start + (end - start) * clamp);
  const r = channel(fromR, toR).toString(16).padStart(2, "0");
  const g = channel(fromG, toG).toString(16).padStart(2, "0");
  const b = channel(fromB, toB).toString(16).padStart(2, "0");
  return `#${r}${g}${b}`;
};

const rgba = (hex: string, alpha: number): string => {
  const [r, g, b] = toRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const isLightBackground = (hex: string): boolean => {
  const [r, g, b] = toRgb(hex);
  return r + g + b > 382;
};

const isRecord = (value: unknown): value is ThemeJsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readVariables = (colors: ThemeJsonObject): Record<string, string> => {
  const variables: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(colors)) {
    if (typeof rawValue !== "string") {
      continue;
    }
    const name = normalizeTokenName(key);
    const value = rawValue.trim();
    if (name === undefined || !COLOR_VALUE.test(value)) {
      continue;
    }
    variables[`${THEME_VARIABLE_PREFIX}${name}`] = value;
  }
  return variables;
};

const PALETTE_ALIASES: Readonly<Record<string, string>> = {
  bg: "background",
  card: "lighter-background",
  fg: "foreground",
  "lighter-bg": "lighter-background",
  "muted-foreground": "muted",
  "selection-background": "selection",
  "selection-bg": "selection",
  surface: "lighter-background",
};

/**
 * Portable terminal-palette roles mapped onto Lounge's semantic tokens.
 * `selection` is a surface colour, while `muted` is a foreground/text colour;
 * `accent` is the interactive primary, not the hover-surface token of the same
 * name in `colors`.
 */
const PALETTE_TOKENS: Readonly<Record<string, readonly string[]>> = {
  accent: ["primary"],
  background: ["background"],
  blue: ["chart-1"],
  cyan: ["chart-5"],
  foreground: ["foreground"],
  green: ["chart-2"],
  "lighter-background": ["card"],
  magenta: ["chart-4"],
  muted: ["muted-foreground"],
  red: ["destructive"],
  selection: ["accent", "muted", "secondary"],
  yellow: ["chart-3", "warning"],
};

const readPalette = (palette: ThemeJsonObject): Record<string, string> => {
  const variables: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(palette)) {
    if (typeof rawValue !== "string") {
      continue;
    }
    const value = rawValue.trim();
    if (!COLOR_VALUE.test(value)) {
      continue;
    }
    const normalized = normalizeKey(key);
    const name = PALETTE_ALIASES[normalized] ?? normalized;
    const targets = PALETTE_TOKENS[name];
    if (targets === undefined) {
      continue;
    }
    for (const target of targets) {
      variables[`${THEME_VARIABLE_PREFIX}${target}`] = value;
    }
  }
  return variables;
};

const readMode = (
  value: unknown,
  background: string | undefined
): ThemeMode => {
  if (value === "light" || value === "dark") {
    return value;
  }
  return background !== undefined && isLightBackground(background)
    ? "light"
    : "dark";
};

const fillDerived = (
  variables: Record<string, string>,
  mode: ThemeMode
): Record<string, string> => {
  const get = (name: string): string | undefined =>
    variables[`${THEME_VARIABLE_PREFIX}${name}`];
  const set = (name: string, value: string): void => {
    const key = `${THEME_VARIABLE_PREFIX}${name}`;
    variables[key] ??= value;
  };

  const backgroundValue = get("background") ?? "#0f0f0f";
  const foregroundValue = get("foreground") ?? "#f1f1f1";
  const primaryValue = get("primary") ?? get("accent") ?? "#3ea6ff";
  const background = normalizeHex(backgroundValue) ?? "#0f0f0f";
  const foreground = normalizeHex(foregroundValue) ?? "#f1f1f1";
  const card =
    get("card") ?? mix(background, foreground, mode === "light" ? 0.04 : 0.08);
  const primaryForeground = get("primary-foreground") ?? background;
  const border = get("border") ?? mix(background, foreground, 0.16);
  const muted =
    get("muted") ?? mix(background, foreground, mode === "light" ? 0.08 : 0.12);
  const secondary = get("secondary") ?? mix(background, foreground, 0.14);
  const accent = get("accent") ?? secondary;
  const mutedForeground =
    get("muted-foreground") ?? mix(foreground, background, 0.35);
  const destructive = get("destructive") ?? "#ff4e45";
  const warning = get("warning") ?? "#fbc02d";

  set("background", backgroundValue);
  set("foreground", foregroundValue);
  set("card", card);
  set("card-foreground", foregroundValue);
  set("popover", card);
  set("popover-foreground", foregroundValue);
  set("primary", primaryValue);
  set("primary-foreground", primaryForeground);
  set("secondary", secondary);
  set("secondary-foreground", foregroundValue);
  set("muted", muted);
  set("muted-foreground", mutedForeground);
  set("accent", accent);
  set("accent-foreground", foregroundValue);
  set("destructive", destructive);
  set("warning", warning);
  set("warning-foreground", backgroundValue);
  set("border", border);
  set("input", rgba(foreground, 0.14));
  set("ring", primaryValue);
  set("chart-1", primaryValue);
  set("chart-2", "#2ba640");
  set("chart-3", warning);
  set("chart-4", destructive);
  set("chart-5", mutedForeground);
  set("sidebar", card);
  set("sidebar-foreground", foregroundValue);
  set("sidebar-primary", primaryValue);
  set("sidebar-primary-foreground", primaryForeground);
  set("sidebar-accent", accent);
  set("sidebar-accent-foreground", foregroundValue);
  set("sidebar-border", border);
  set("sidebar-ring", primaryValue);
  set("color-scheme", mode);
  return variables;
};

/** Parses a theme document; returns `undefined` when it carries no colors. */
export const themeStateFromJson = (
  value: unknown
): LoungeThemeState | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const paletteVariables = isRecord(value.palette)
    ? readPalette(value.palette)
    : {};
  const colorVariables = isRecord(value.colors)
    ? readVariables(value.colors)
    : {};
  const provided = { ...paletteVariables, ...colorVariables };
  if (Object.keys(provided).length === 0) {
    return undefined;
  }
  const background = normalizeHex(
    provided[`${THEME_VARIABLE_PREFIX}background`]
  );
  const mode = readMode(value.mode, background);
  const variables = fillDerived(provided, mode);
  return { mode, source: "file", variables };
};

/** Parses a theme file's text; malformed JSON yields `undefined`. */
export const themeStateFromFile = (
  source: string
): LoungeThemeState | undefined => {
  try {
    return themeStateFromJson(JSON.parse(source) as unknown);
  } catch {
    return undefined;
  }
};

/**
 * The built-in light palette: YouTube's light colours, used when the user
 * chooses Light (or System resolves to light) without custom theming enabled.
 * The built-in dark look stays the stylesheet's own YouTube defaults.
 */
const BUILT_IN_LIGHT_THEME_STATE: LoungeThemeState = (() => {
  const variables = fillDerived(
    {
      "--lounge-theme-accent": "#e5e5e5",
      "--lounge-theme-background": "#ffffff",
      "--lounge-theme-border": "#e5e5e5",
      "--lounge-theme-card": "#f9f9f9",
      "--lounge-theme-foreground": "#0f0f0f",
      "--lounge-theme-muted": "#f2f2f2",
      "--lounge-theme-muted-foreground": "#606060",
      "--lounge-theme-popover": "#ffffff",
      "--lounge-theme-primary": "#065fd4",
      "--lounge-theme-primary-foreground": "#ffffff",
      "--lounge-theme-secondary": "#f2f2f2",
      "--lounge-theme-sidebar": "#f9f9f9",
    },
    "light"
  );
  return Object.freeze({
    mode: "light",
    source: "default",
    variables: Object.freeze(variables),
  });
})();

/** Resolves the preferred mode against the OS colour scheme. */
export const resolveThemeMode = (
  preference: ThemeModePreference,
  systemDark: boolean
): ThemeMode => {
  if (preference !== "system") {
    return preference;
  }
  return systemDark ? "dark" : "light";
};

export interface EffectiveThemeOptions {
  readonly customTheme: boolean;
  readonly mode: ThemeModePreference;
  readonly systemDark: boolean;
}

/**
 * Picks the theme state applied to every document: the custom `theme.json`
 * when enabled and present, otherwise the built-in look for the resolved mode.
 */
export const effectiveThemeState = (
  fileState: LoungeThemeState,
  options: EffectiveThemeOptions
): LoungeThemeState => {
  if (options.customTheme && fileState.source === "file") {
    return fileState;
  }
  const mode = resolveThemeMode(options.mode, options.systemDark);
  if (mode === "light") {
    return BUILT_IN_LIGHT_THEME_STATE;
  }
  return { ...DEFAULT_THEME_STATE, mode };
};

export const PAGE_THEME_STYLE_ID = "lounge-page-theme";

/**
 * Maps the Lounge theme variables onto YouTube / YouTube Music's own tokens.
 * Only injected when a theme is active, so the default app stays untouched.
 */
export const PAGE_THEME_CSS = `
body:has(ytmusic-app),
body:has(ytd-app) {
  background-color: var(--lounge-theme-background) !important;
  color: var(--lounge-theme-foreground) !important;
}
ytmusic-app,
ytmusic-app-layout {
  background-color: var(--lounge-theme-background) !important;
}
:root {
  color-scheme: var(--lounge-theme-color-scheme, dark) !important;
  --ytmusic-background: var(--lounge-theme-background) !important;
  --ytmusic-nav-bar: var(--lounge-theme-background) !important;
  --ytmusic-detail-header: var(--lounge-theme-background) !important;
  --ytmusic-player-page-background: var(--lounge-theme-background) !important;
  --ytmusic-general-background-c: var(--lounge-theme-background) !important;
  --ytmusic-general-background-a: var(--lounge-theme-card) !important;
  --ytmusic-general-background-b: var(--lounge-theme-card) !important;
  --ytmusic-player-bar-background: var(--lounge-theme-card) !important;
  --ytmusic-brand-background-solid: var(--lounge-theme-card) !important;
  --ytmusic-static-brand-black: var(--lounge-theme-card) !important;
  --ytmusic-menu-popup-background: var(--lounge-theme-popover) !important;
  --ytmusic-search-background: var(--lounge-theme-card) !important;
  --ytmusic-search-bar-background: var(--lounge-theme-input) !important;
  --ytmusic-search-border: var(--lounge-theme-border) !important;
  --ytmusic-color-input-border: var(--lounge-theme-border) !important;
  --ytmusic-chip-border-color: var(--lounge-theme-border) !important;
  --ytmusic-outline-button-border-color: var(--lounge-theme-border) !important;
  --ytmusic-divider: var(--lounge-theme-border) !important;
  --ytmusic-guide-divider: var(--lounge-theme-border) !important;
  --ytmusic-color-black1: var(--lounge-theme-card) !important;
  --ytmusic-color-black2: var(--lounge-theme-card) !important;
  --ytmusic-color-black3: var(--lounge-theme-card) !important;
  --ytmusic-color-black4: var(--lounge-theme-background) !important;
  --ytmusic-color-blackpure: var(--lounge-theme-background) !important;
  --ytmusic-av-toggle-background: var(--lounge-theme-card) !important;
  --ytmusic-dialog-background-color: var(--lounge-theme-popover) !important;
  --ytmusic-dropdown-background: var(--lounge-theme-popover) !important;
  --ytmusic-dropdown-border-color: var(--lounge-theme-border) !important;
  --ytmusic-dropdown-item-hover-background: var(--lounge-theme-accent) !important;
  --ytmusic-footer-background: var(--lounge-theme-card) !important;
  --ytmusic-menu-renderer-button-hover-background: var(--lounge-theme-muted) !important;
  --ytmusic-guide-hover: var(--lounge-theme-muted) !important;
  --ytmusic-explore-chip-background: var(--lounge-theme-muted) !important;
  --ytmusic-badge-chip-background: var(--lounge-theme-muted) !important;
  --ytmusic-ten-percent-layer: var(--lounge-theme-muted) !important;
  --ytmusic-color-white1-alpha10: var(--lounge-theme-muted) !important;
  --ytmusic-color-white1-alpha15: var(--lounge-theme-muted) !important;
  --ytmusic-color-white1-alpha20: var(--lounge-theme-muted) !important;
  --ytmusic-color-white1-alpha25: var(--lounge-theme-muted) !important;
  --ytmusic-color-white1-alpha30: var(--lounge-theme-muted) !important;
  --ytmusic-color-white-opacity-0-05: var(--lounge-theme-muted) !important;
  --ytmusic-overlay-button-primary: var(--lounge-theme-accent) !important;
  --ytmusic-overlay-button-secondary: var(--lounge-theme-muted) !important;
  --ytmusic-overlay-background-light: var(--lounge-theme-card) !important;
  --ytmusic-overlay-background-medium: var(--lounge-theme-background) !important;
  --ytmusic-text-primary: var(--lounge-theme-foreground) !important;
  --ytmusic-color-white1: var(--lounge-theme-foreground) !important;
  --ytmusic-color-white1-alpha95: var(--lounge-theme-foreground) !important;
  --ytmusic-static-brand-white: var(--lounge-theme-foreground) !important;
  --ytmusic-overlay-text-primary: var(--lounge-theme-foreground) !important;
  --ytmusic-text-primary-inverse: var(--lounge-theme-primary-foreground) !important;
  --ytmusic-text-secondary: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-color-grey2: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-color-grey3: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-color-grey4: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-color-grey5: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-inactive-tab: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-player-bar-ink-color: var(--lounge-theme-foreground) !important;
  --ytmusic-player-page-tab-text-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-search-box-text-secondary: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-search-suggestion-text-secondary: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-search-suggestion-icon-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-inline-badge-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-message-renderer-text-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-message-renderer-icon-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-call-to-action: var(--lounge-theme-ring) !important;
  --ytmusic-themed-blue: var(--lounge-theme-ring) !important;
  --ytmusic-color-lightblue: var(--lounge-theme-ring) !important;
  --ytmusic-focus-active: var(--lounge-theme-ring) !important;
  --ytmusic-setting-item-toggle-active: var(--lounge-theme-ring) !important;
  --ytmusic-search-suggestion-focus-active: var(--lounge-theme-ring) !important;
  --ytmusic-progress-container: var(--lounge-theme-muted) !important;
  --ytmusic-playback-progress-color: var(--lounge-theme-primary) !important;
  --ytmusic-play-pause-button-background: var(--lounge-theme-primary) !important;
  --ytmusic-responsive-header-primary-button-background: var(--lounge-theme-primary) !important;
  --ytmusic-color-lightred: var(--lounge-theme-destructive) !important;
  --ytmusic-color-youtubered: var(--lounge-theme-destructive) !important;
  --ytmusic-static-brand-red: var(--lounge-theme-destructive) !important;
  --ytmusic-color-mediumred: var(--lounge-theme-destructive) !important;
  --ytmusic-overlay-background-brand: var(--lounge-theme-destructive) !important;
  --ytmusic-color-yellow: var(--lounge-theme-warning) !important;
  --ytmusic-static-ad-yellow: var(--lounge-theme-warning) !important;
  --ytmusic-color-lightgreen: var(--lounge-theme-chart-2) !important;
  --ytmusic-themed-green: var(--lounge-theme-chart-2) !important;
  --ytmusic-alert-with-actions-background: var(--lounge-theme-card) !important;
  --ytmusic-alert-with-actions-header-text: var(--lounge-theme-foreground) !important;
  --ytmusic-setting-single-option-menu-dropdown-background: var(--lounge-theme-popover) !important;
  --ytmusic-settings-page-category-selected-background: var(--lounge-theme-accent) !important;
  --ytmusic-settings-page-category-focus-background: var(--lounge-theme-accent) !important;
  --ytmusic-settings-page-category-divider-color: var(--lounge-theme-border) !important;
  --ytmusic-setting-category-collection-divider-color: var(--lounge-theme-border) !important;
  --ytmusic-setting-category-collection-divider-color: var(--lounge-theme-border) !important;
  --ytmusic-color-navyblue: var(--lounge-theme-card) !important;
  --ytmusic-nav-bar: var(--lounge-theme-background) !important;
  --ytmusic-two-row-item-thumbnail-scrim-color: var(--lounge-theme-background) !important;
  --ytmusic-two-column-browse-results-description-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-card-shelf-renderer-filled-button-label-color: var(--lounge-theme-primary-foreground) !important;
  --ytmusic-card-shelf-renderer-subtitle-badge-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-card-shelf-renderer-undercards-background: var(--lounge-theme-muted) !important;
  --ytmusic-static-ad-yellow: var(--lounge-theme-warning) !important;

  --yt-spec-base-background: var(--lounge-theme-background) !important;
  --yt-spec-raised-background: var(--lounge-theme-card) !important;
  --yt-spec-menu-background: var(--lounge-theme-popover) !important;
  --yt-spec-general-background-a: var(--lounge-theme-background) !important;
  --yt-spec-general-background-b: var(--lounge-theme-card) !important;
  --yt-spec-text-primary: var(--lounge-theme-foreground) !important;
  --yt-spec-text-secondary: var(--lounge-theme-muted-foreground) !important;
  --yt-spec-call-to-action: var(--lounge-theme-ring) !important;
  --yt-spec-10-percent-layer: var(--lounge-theme-muted) !important;
  --yt-spec-brand-background-primary: var(--lounge-theme-card) !important;
  --yt-spec-button-chip-background-hover: var(--lounge-theme-accent) !important;
  --ytmusic-color-white1-alpha70: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-color-white1-alpha50: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-color-close-button: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-color-badge: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-av-toggle-inactive-text-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-av-toggle-disabled-text-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-player-bar-disabled-secondary-color: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-player-controls-button-disabled: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-setting-item-toggle-inactive-button: var(--lounge-theme-muted-foreground) !important;
  --ytmusic-search-suggestion-focus-active-background: var(--lounge-theme-accent) !important;
  --ytmusic-menu-item-focus-background-color: var(--lounge-theme-accent) !important;
  --ytmusic-chip-cloud-chip-renderer-focus-background: var(--lounge-theme-accent) !important;
  --ytmusic-multiselect-form-item-border-color: var(--lounge-theme-border) !important;
  --ytmusic-multiselect-form-item-focus-background-color: var(--lounge-theme-accent) !important;
  --ytmusic-multiselect-form-item-hover-background-color: var(--lounge-theme-accent) !important;
  --ytmusic-shelf-bottom-button-border-color: var(--lounge-theme-border) !important;
  --ytmusic-navigation-button-outline-color: var(--lounge-theme-border) !important;
  --ytmusic-immersive-carousel-button-border: var(--lounge-theme-border) !important;
  --ytmusic-radio-builder-dialog-chip-divider-color: var(--lounge-theme-border) !important;
  --ytmusic-player-bar-container-color: var(--lounge-theme-border) !important;
  --ytmusic-toggle-button-chip-border-color: var(--lounge-theme-border) !important;
  --ytmusic-toggle-button-chip-active-background: var(--lounge-theme-primary) !important;
  --ytmusic-inverted-background: var(--lounge-theme-primary) !important;
  --ytmusic-playlist-item-height: var(--lounge-theme-card) !important;
  --ytmusic-dropdown-error-color: var(--lounge-theme-destructive) !important;
  --ytmusic-tabs-stuck-background: var(--lounge-theme-background) !important;
  --ytmusic-guide-entry-focus-border: var(--lounge-theme-foreground) !important;
  --ytmusic-touch-response: var(--lounge-theme-foreground) !important;
  --ytmusic-wordmark-text: var(--lounge-theme-foreground) !important;
  --yt-sys-color-baseline--tonal-wash: var(--lounge-theme-muted) !important;
  --yt-sys-color-baseline--tonal-rim: var(--lounge-theme-border) !important;
  --yt-sys-color-baseline--solid-wash: var(--lounge-theme-accent) !important;
  --yt-sys-color-baseline--solid-rim: var(--lounge-theme-border) !important;
  --yt-sys-color-baseline--overlay-text-primary: var(--lounge-theme-foreground) !important;
  --yt-sys-color-baseline--overlay-text-secondary: var(--lounge-theme-muted-foreground) !important;
  --yt-sys-color-baseline--overlay-text-disabled: var(--lounge-theme-muted-foreground) !important;
  --yt-sys-color-baseline--overlay-additive-background: var(--lounge-theme-card) !important;
  --yt-sys-color-baseline--overlay-tonal-wash: var(--lounge-theme-accent) !important;
  --yt-sys-color-baseline--overlay-tonal-rim: var(--lounge-theme-border) !important;
}
`;

const documentStyle = (document: Document): CSSStyleDeclaration | undefined => {
  const root = document.documentElement;
  return root === null ? undefined : root.style;
};

const applyPageTheme = (document: Document, active: boolean): void => {
  let style = document.querySelector(`#${PAGE_THEME_STYLE_ID}`);
  if (!active) {
    style?.remove();
    return;
  }
  if (style === null || style === undefined) {
    style = document.createElement("style");
    style.id = PAGE_THEME_STYLE_ID;
    (document.head ?? document.documentElement)?.append(style);
  }
  if (style.textContent !== PAGE_THEME_CSS) {
    style.textContent = PAGE_THEME_CSS;
  }
};

/**
 * Writes one theme's CSS variables onto a document root and updates the page
 * theme mapping. Safe to call before the root exists.
 */
export const applyThemeState = (
  document: Document,
  state: Pick<LoungeThemeState, "variables">
): void => {
  const style = documentStyle(document);
  if (style === undefined) {
    return;
  }
  for (let index = style.length - 1; index >= 0; index -= 1) {
    const name = style.item(index);
    if (name.startsWith(THEME_VARIABLE_PREFIX)) {
      style.removeProperty(name);
    }
  }
  const entries = Object.entries(state.variables);
  for (const [name, value] of entries) {
    if (name.startsWith(THEME_VARIABLE_PREFIX)) {
      style.setProperty(name, value);
    }
  }
  applyPageTheme(document, entries.length > 0);
};

/** Used by the tests' color math assertions. */
export type { ColorMap };
