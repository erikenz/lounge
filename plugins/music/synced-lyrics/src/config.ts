/**
 * The plugin's config: the optional translation, who supplies timed lyrics, and
 * the languages the user already understands.
 *
 * `translate` is off by default and is the whole privacy decision for
 * translation: while it is off the panel renders the text the app already has
 * and makes no translate request of its own. `targetLang` is only read when it
 * is on.
 *
 * `provider` selects who the component asks for timed lyrics. LRCLIB is the only
 * value today, and it is on by default: unlike translation it sends no lyric
 * text anywhere, only a track's artist, title and duration (see the README).
 *
 * `knownLanguages` is the set of languages the listener already speaks. The
 * translate request cannot know a lyric set's source language before it is made,
 * so the panel asks once, reads the detected source out of the answer, and when
 * that source is a known language it keeps the original text on screen instead
 * of the translation. The settings UI is a multi-select that sends the picked
 * base codes as the stored array, and {@link parseKnownLanguages} stays the one
 * normaliser behind it: a value written any other way (an old comma-separated
 * string, a hand-edited file) still becomes the array the panel reads.
 *
 * `fontSize` is the lyric line size in the panel, in CSS pixels. Like the rest
 * of the config it is read once, when the panel opens.
 *
 * The schema is the only validator (`ctx.set` runs it on every write), so a
 * value stored by hand-editing `config.json` is rejected on load rather than
 * reaching a request URL.
 */
import { z } from "zod";

import {
  DEEPL_API_KEY_PATH,
  DEFAULT_DISPLAY,
  DEFAULT_FALLBACK,
  DEFAULT_FONT_SIZE,
  DEFAULT_PROVIDER,
  DEFAULT_TARGET_LANG,
  DEFAULT_MIXED_LANGUAGE,
  DEFAULT_TRANSLATION_PROVIDER,
  DISPLAY_MODES,
  DISPLAY_PATH,
  FALLBACK_PATH,
  FONT_SIZE_PATH,
  KNOWN_LANGUAGES_PATH,
  LIBRETRANSLATE_API_KEY_PATH,
  MIXED_LANGUAGE_PATH,
  LIBRETRANSLATE_URL_PATH,
  MAX_FONT_SIZE,
  MAX_KNOWN_LANGUAGES,
  MIN_FONT_SIZE,
  PROVIDER_PATH,
  PROVIDERS,
  TARGET_LANG_PATH,
  TRANSLATE_PATH,
  TRANSLATION_PROVIDER_PATH,
  TRANSLATION_PROVIDERS,
} from "./paths";
import type { TranslationProvider } from "./paths";
import { isLanguageCode } from "./translate";

/** What the plugin reads out of its own config, with defaults applied. */
export interface SyncedLyricsConfig {
  /**
   * Where the lyrics are shown: inside YouTube's lyrics tab (`tab`), in the
   * fixed box over the page (`page`), or in the overlay panel (`window`).
   */
  readonly display: (typeof DISPLAY_MODES)[number];
  /** Lyric line size in the panel, in CSS pixels. */
  readonly fontSize: number;
  readonly knownLanguages: readonly string[];
  readonly provider: (typeof PROVIDERS)[number];
  /** Whether a provider without synced lyrics hands the track to another. */
  readonly fallback: boolean;
  readonly translate: boolean;
  /** Whether mixed-language songs gate each line separately. */
  readonly translateMixedLanguage: boolean;
  readonly targetLang: string;
  /** Which service the translation request goes to. */
  readonly translationProvider: TranslationProvider;
  /** DeepL API key; empty means DeepL is not configured. */
  readonly deeplApiKey: string;
  /** LibreTranslate base URL; empty means LibreTranslate is not configured. */
  readonly libreTranslateUrl: string;
  /** Optional LibreTranslate API key. */
  readonly libreTranslateApiKey: string;
}

/** One entry of `knownLanguages`: a lowercase two-letter language code. */
const KNOWN_LANGUAGE = /^[a-z]{2}$/u;

/**
 * A stored font size the panel can render.
 *
 * Whole pixels inside the settings range only: the value reaches a CSS length,
 * and a fractional or out-of-range one is a hand-edited file, not a choice.
 */
const isFontSize = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= MIN_FONT_SIZE &&
  value <= MAX_FONT_SIZE;

/**
 * Splits a settings string — or normalises an already-split array — into the
 * codes the panel compares against.
 *
 * The settings UI sends one scalar ("en, es, DE"), so splitting, lowercasing
 * and validating happens here, on the way into config. Anything that is not a
 * two-letter code is dropped rather than rejected: the field writes on every
 * debounced keystroke, and half-typed input must never fail the whole write.
 * Duplicates collapse and the list is capped at {@link MAX_KNOWN_LANGUAGES}.
 *
 * Never throws: an unreadable value is simply "no known languages".
 */
export const parseKnownLanguages = (value: unknown): readonly string[] => {
  let parts: readonly unknown[] = [];
  if (Array.isArray(value)) {
    parts = value;
  } else if (typeof value === "string") {
    parts = value.split(",");
  }
  const codes: string[] = [];
  for (const part of parts) {
    if (typeof part !== "string") {
      continue;
    }
    const code = part.trim().toLowerCase();
    if (KNOWN_LANGUAGE.test(code) && !codes.includes(code)) {
      codes.push(code);
    }
  }
  return codes.slice(0, MAX_KNOWN_LANGUAGES);
};

/**
 * A stored config object, as `ctx.set` sees it.
 *
 * Defaults are part of the schema, so the first write of any key stores all of
 * them: a config file that names only `translate` still round-trips through the
 * schema with `targetLang`, `knownLanguages` and `provider` filled in.
 */
export const configSchema = z.object({
  [DISPLAY_PATH]: z.enum(DISPLAY_MODES).default(DEFAULT_DISPLAY),
  [FONT_SIZE_PATH]: z
    .number()
    .int()
    .min(MIN_FONT_SIZE)
    .max(MAX_FONT_SIZE)
    .default(DEFAULT_FONT_SIZE),
  [KNOWN_LANGUAGES_PATH]: z.preprocess(
    // The settings UI sends the stored array directly; the scalar string is the
    // shape older configs (and hand edits) hold, so it keeps splitting here.
    (value) => (typeof value === "string" ? parseKnownLanguages(value) : value),
    z
      .array(z.string().regex(KNOWN_LANGUAGE))
      .max(MAX_KNOWN_LANGUAGES)
      .default([])
  ),
  [PROVIDER_PATH]: z.enum(PROVIDERS).default(DEFAULT_PROVIDER),
  [FALLBACK_PATH]: z.boolean().default(DEFAULT_FALLBACK),
  [TARGET_LANG_PATH]: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[a-z]{2,8})?$/iu)
    .default(DEFAULT_TARGET_LANG),
  [TRANSLATE_PATH]: z.boolean().default(false),
  [MIXED_LANGUAGE_PATH]: z.boolean().default(DEFAULT_MIXED_LANGUAGE),
  [TRANSLATION_PROVIDER_PATH]: z
    .enum(TRANSLATION_PROVIDERS)
    .default(DEFAULT_TRANSLATION_PROVIDER),
  [DEEPL_API_KEY_PATH]: z.string().default(""),
  [LIBRETRANSLATE_URL_PATH]: z.string().default(""),
  [LIBRETRANSLATE_API_KEY_PATH]: z.string().default(""),
});

/**
 * One stored-config value map, as the fakes in the tests hand it to a reader.
 *
 * `ctx.get` cannot know a path's type, so the stored value is `unknown` until
 * the schema below narrows it — the `unknown` value type here is that contract,
 * not an assumption about what was written.
 */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- `unknown` IS the contract: a config path's type is known only to its owner.
export type StoredConfig = Record<string, unknown>;

/** The read side of a plugin context (`ctx.get`). */
export interface ConfigReader {
  readonly get: (path: string) => unknown;
}

/**
 * Reads the config with defaults, independent of whether it was ever written.
 *
 * A stored value that the schema would reject (hand-edited file, a language tag
 * typed into the wrong key) falls back to the default here too: the panel must
 * open with a request URL it can build, not with `tl=undefined`, and the
 * component must never ask a provider id that does not exist. `knownLanguages`
 * is normalised rather than rejected: a junk entry only loses that entry.
 */
export const readConfig = (ctx: ConfigReader): SyncedLyricsConfig => {
  const display = ctx.get(DISPLAY_PATH);
  const fallback = ctx.get(FALLBACK_PATH);
  const fontSize = ctx.get(FONT_SIZE_PATH);
  const knownLanguages = ctx.get(KNOWN_LANGUAGES_PATH);
  const provider = ctx.get(PROVIDER_PATH);
  const translate = ctx.get(TRANSLATE_PATH);
  const mixedLanguage = ctx.get(MIXED_LANGUAGE_PATH);
  const targetLang = ctx.get(TARGET_LANG_PATH);
  const translationProvider = ctx.get(TRANSLATION_PROVIDER_PATH);
  const deeplApiKey = ctx.get(DEEPL_API_KEY_PATH);
  const libreTranslateUrl = ctx.get(LIBRETRANSLATE_URL_PATH);
  const libreTranslateApiKey = ctx.get(LIBRETRANSLATE_API_KEY_PATH);

  return {
    deeplApiKey: typeof deeplApiKey === "string" ? deeplApiKey : "",
    display: DISPLAY_MODES.find((mode) => mode === display) ?? DEFAULT_DISPLAY,
    fontSize: isFontSize(fontSize) ? fontSize : DEFAULT_FONT_SIZE,
    knownLanguages: parseKnownLanguages(knownLanguages),
    libreTranslateApiKey:
      typeof libreTranslateApiKey === "string" ? libreTranslateApiKey : "",
    libreTranslateUrl:
      typeof libreTranslateUrl === "string" ? libreTranslateUrl : "",
    provider: PROVIDERS.find((id) => id === provider) ?? DEFAULT_PROVIDER,
    // The boolean's default is `true`, so an absent value means enabled (the
    // same rule the schema's `.default` applies to a first write).
    fallback: fallback !== false,
    targetLang: isLanguageCode(targetLang) ? targetLang : DEFAULT_TARGET_LANG,
    translate: translate === true,
    translateMixedLanguage: mixedLanguage !== false,
    translationProvider:
      TRANSLATION_PROVIDERS.find((id) => id === translationProvider) ??
      DEFAULT_TRANSLATION_PROVIDER,
  };
};
