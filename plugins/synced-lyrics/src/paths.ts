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
