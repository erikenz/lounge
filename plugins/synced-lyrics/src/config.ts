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
 * of the translation. The settings UI is a single text field (`"en, es, de"`),
 * so {@link parseKnownLanguages} is the one place a string becomes the array
 * the schema and the panel use.
 *
 * The schema is the only validator (`ctx.set` runs it on every write), so a
 * value stored by hand-editing `config.json` is rejected on load rather than
 * reaching a request URL.
 */
import { z } from "zod";

import {
  DEFAULT_PROVIDER,
  DEFAULT_TARGET_LANG,
  KNOWN_LANGUAGES_PATH,
  MAX_KNOWN_LANGUAGES,
  PROVIDER_PATH,
  PROVIDERS,
  TARGET_LANG_PATH,
  TRANSLATE_PATH,
} from "./paths";
import { isLanguageCode } from "./translate";

/** What the plugin reads out of its own config, with defaults applied. */
export interface SyncedLyricsConfig {
  readonly knownLanguages: readonly string[];
  readonly provider: (typeof PROVIDERS)[number];
  readonly translate: boolean;
  readonly targetLang: string;
}

/** One entry of `knownLanguages`: a lowercase two-letter language code. */
const KNOWN_LANGUAGE = /^[a-z]{2}$/u;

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
  [KNOWN_LANGUAGES_PATH]: z.preprocess(
    // The settings UI is scalar; the stored value is the array the panel reads.
    (value) => (typeof value === "string" ? parseKnownLanguages(value) : value),
    z
      .array(z.string().regex(KNOWN_LANGUAGE))
      .max(MAX_KNOWN_LANGUAGES)
      .default([])
  ),
  [PROVIDER_PATH]: z.enum(PROVIDERS).default(DEFAULT_PROVIDER),
  [TARGET_LANG_PATH]: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[a-z]{2,8})?$/iu)
    .default(DEFAULT_TARGET_LANG),
  [TRANSLATE_PATH]: z.boolean().default(false),
});

/** The read side of a plugin context (`ctx.get`). */
export interface ConfigReader {
  readonly get: <T = unknown>(path: string) => T | undefined;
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
  const knownLanguages = ctx.get<unknown>(KNOWN_LANGUAGES_PATH);
  const provider = ctx.get<unknown>(PROVIDER_PATH);
  const translate = ctx.get<unknown>(TRANSLATE_PATH);
  const targetLang = ctx.get<unknown>(TARGET_LANG_PATH);

  return {
    knownLanguages: parseKnownLanguages(knownLanguages),
    provider: PROVIDERS.find((id) => id === provider) ?? DEFAULT_PROVIDER,
    targetLang: isLanguageCode(targetLang) ? targetLang : DEFAULT_TARGET_LANG,
    translate: translate === true,
  };
};
