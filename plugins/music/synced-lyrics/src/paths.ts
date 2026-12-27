/**
 * Config paths and defaults, in one place.
 *
 * `ctx.get` / `ctx.set` take dotted paths inside the plugin's own config object,
 * so these strings are the contract between the settings descriptor, the schema
 * and the reader: a write from the settings UI lands where the panel reads it.
 */

/** Enables the optional translation request. Off by default: it leaves the app. */
export const TRANSLATE_PATH = "translate";

/** Target language tag for the translation request (`en`, `pt-br`, …). */
export const TARGET_LANG_PATH = "targetLang";

/** Default target language; the app's own UI language is not a source of truth. */
export const DEFAULT_TARGET_LANG = "en";

/**
 * Which lyrics provider the component asks first for a track.
 *
 * `auto` keeps the old behavior — the configured lookup order starts on
 * LRCLIB, and NetEase answers when LRCLIB has nothing; a named provider is
 * asked first, with the others as fallbacks. When no source has timed lyrics,
 * the layer shows YouTube's own shelf — the fallback the picker's value
 * resolves to when nothing was configured.
 *
 * The picker inside the lyrics tab lists the providers by name and writes this
 * same key: choosing one there re-aims the lookup (and future tracks) at that
 * provider.
 */
export const PROVIDER_PATH = "provider";

/** The provider values {@link PROVIDER_PATH} accepts. */
export const PROVIDERS = ["auto", "lrclib", "netease", "youtube"] as const;

/** Default provider: the automatic lookup order, as the app has always used. */
export const DEFAULT_PROVIDER = "auto";

/**
 * Whether the plugin may ask a different provider when the configured one
 * cannot answer a track with synced lyrics.
 *
 * Checked (the default), the lookup falls through to the other providers until
 * one answers. Unchecked, the configured provider's own answer stands — plain
 * text where plain text is what it has, with an explanation on screen — and no
 * other provider is asked for that track.
 */
export const FALLBACK_PATH = "fallback";

/** Default: fallback stays available, as the plugin has always behaved. */
export const DEFAULT_FALLBACK = true;

/**
 * Languages the user already understands, as lowercase two-letter codes.
 *
 * Stored as an array — the shape the settings UI's multi-select sends directly,
 * and what the schema keeps normalising older comma-separated strings into.
 */
export const KNOWN_LANGUAGES_PATH = "knownLanguages";

/** How many known languages are kept; past this the extra codes are dropped. */
export const MAX_KNOWN_LANGUAGES = 8;

/**
 * Font size of a lyric line in the panel, in CSS pixels.
 *
 * Baked into the panel document at open time (see `./panel`), like the
 * translation settings: a changed size applies to the next panel open.
 */
export const FONT_SIZE_PATH = "fontSize";

/** Default lyric font size: readable at panel distance, adjustable 10-28. */
export const DEFAULT_FONT_SIZE = 16;

/** Smallest lyric font size the settings field and the schema accept. */
export const MIN_FONT_SIZE = 10;

/** Largest lyric font size the settings field and the schema accept. */
export const MAX_FONT_SIZE = 28;

/** Step of the settings field's number input. */
export const FONT_SIZE_STEP = 1;

/**
 * Where the lyrics are shown.
 *
 * `tab` renders them INSIDE YouTube's own lyrics tab (`./page`,
 * `./layer-runtime`), which is the tab's whole purpose: nothing else on the
 * page is covered — the queue, the comments and the video stay as they were —
 * and the lyrics disappear with the tab, the way YouTube's own text does.
 *
 * `page` keeps the older fixed layer: a translucent box floating over the right
 * of the interface. It is what tab mode falls back to when the lyrics pane
 * cannot be found, and it is still a choice of its own for anyone who prefers
 * reading the lyrics beside the queue.
 *
 * `window` opens the OS overlay panel.
 *
 * `tab` is the default because both other surfaces cover something the user is
 * looking at: the page box sits on top of YouTube's own UI, and a floating
 * window sits on top of whatever else is on the desktop.
 */
export const DISPLAY_PATH = "display";

/** The accepted {@link DISPLAY_PATH} values. */
export const DISPLAY_MODES = ["tab", "page", "window"] as const;

/** Default display: inside YouTube's lyrics tab, no floating box. */
export const DEFAULT_DISPLAY = "tab";

/**
 * Which translation service the optional translation request goes to.
 *
 * `google` is the keyless `gtx` endpoint the plugin has always used; `deepl`
 * uses the official API with a user-provided key; `libretranslate` talks to a
 * user-supplied instance URL (self-hosted or hosted) with an optional key.
 */
export const TRANSLATION_PROVIDER_PATH = "translationProvider";

/** The translation provider values {@link TRANSLATION_PROVIDER_PATH} accepts. */
export const TRANSLATION_PROVIDERS = [
  "google",
  "deepl",
  "libretranslate",
] as const;

/** One accepted translation provider id. */
export type TranslationProvider = (typeof TRANSLATION_PROVIDERS)[number];

/** Default translation provider: the keyless Google endpoint, as before. */
export const DEFAULT_TRANSLATION_PROVIDER: TranslationProvider = "google";

/** DeepL API key; empty means DeepL is not configured. */
export const DEEPL_API_KEY_PATH = "deeplApiKey";

/** Base URL of a LibreTranslate instance; empty means not configured. */
export const LIBRETRANSLATE_URL_PATH = "libreTranslateUrl";

/** Optional API key for a LibreTranslate instance that requires one. */
export const LIBRETRANSLATE_API_KEY_PATH = "libreTranslateApiKey";

/**
 * Whether lines whose language the listener does not speak are translated in a
 * mixed-language song instead of treating the whole lyric set as one language.
 */
export const MIXED_LANGUAGE_PATH = "translateMixedLanguage";

/** Default: mixed-language lines are translated (best effort on Google). */
export const DEFAULT_MIXED_LANGUAGE = true;
