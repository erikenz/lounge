/**
 * Config paths and defaults, in one place.
 *
 * `ctx.get` / `ctx.set` take dotted paths inside the plugin's own config object,
 * so these strings are the contract between the settings descriptor, the schema
 * and the reader: a write from the settings UI lands where the panel reads it.
 */

/** Enables the optional translation request. Off by default: it leaves the app. */
export const TRANSLATE_PATH = "translate";

/** Target language tag for the translation request (`en`, `pt-BR`, …). */
export const TARGET_LANG_PATH = "targetLang";

/** Default target language; the app's own UI language is not a source of truth. */
export const DEFAULT_TARGET_LANG = "en";

/**
 * Which lyrics provider the component asks when a track starts.
 *
 * LRCLIB is the only one, and the field exists because it is the seam a second
 * provider plugs into: the component reads it, the schema validates it, and the
 * settings UI renders it as a select rather than free text.
 */
export const PROVIDER_PATH = "provider";

/** The provider ids {@link PROVIDER_PATH} accepts. */
export const PROVIDERS = ["lrclib"] as const;

/** Default provider: the only one, so the default and the value are one thing. */
export const DEFAULT_PROVIDER = "lrclib";

/**
 * Languages the user already understands, as lowercase two-letter codes.
 *
 * Stored as an array (the schema's shape) even though the settings UI is one
 * text field: the field sends "en, es, DE" and the schema splits and validates
 * it on the way in, so what the panel reads is always the array.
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
