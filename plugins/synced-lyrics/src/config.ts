/**
 * The plugin's config: two settings, both about the optional translation.
 *
 * `translate` is off by default and is the whole privacy decision: while it is
 * off the panel renders the text the app already has and makes no request of its
 * own. `targetLang` is only read when it is on.
 *
 * The schema is the only validator (`ctx.set` runs it on every write), so a
 * value stored by hand-editing `config.json` is rejected on load rather than
 * reaching a request URL.
 */
import { z } from "zod";

import { DEFAULT_TARGET_LANG, TARGET_LANG_PATH, TRANSLATE_PATH } from "./paths";
import { isLanguageCode } from "./translate";

/** What the plugin reads out of its own config, with defaults applied. */
export interface SyncedLyricsConfig {
  readonly translate: boolean;
  readonly targetLang: string;
}

/**
 * A stored config object, as `ctx.set` sees it.
 *
 * Defaults are part of the schema, so the first write of either key stores both:
 * a config file that names only `translate` still round-trips through the schema
 * with `targetLang` filled in.
 */
export const configSchema = z.object({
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
 * open with a request URL it can build, not with `tl=undefined`.
 */
export const readConfig = (ctx: ConfigReader): SyncedLyricsConfig => {
  const translate = ctx.get<unknown>(TRANSLATE_PATH);
  const targetLang = ctx.get<unknown>(TARGET_LANG_PATH);

  return {
    targetLang: isLanguageCode(targetLang) ? targetLang : DEFAULT_TARGET_LANG,
    translate: translate === true,
  };
};
