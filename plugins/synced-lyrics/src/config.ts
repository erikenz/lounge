/**
 * The plugin's config: two settings about the optional translation, and the
 * lyrics provider the component asks on track start.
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
 * The schema is the only validator (`ctx.set` runs it on every write), so a
 * value stored by hand-editing `config.json` is rejected on load rather than
 * reaching a request URL.
 */
import { z } from "zod";

import {
  DEFAULT_PROVIDER,
  DEFAULT_TARGET_LANG,
  PROVIDER_PATH,
  PROVIDERS,
  TARGET_LANG_PATH,
  TRANSLATE_PATH,
} from "./paths";
import { isLanguageCode } from "./translate";

/** What the plugin reads out of its own config, with defaults applied. */
export interface SyncedLyricsConfig {
  readonly provider: (typeof PROVIDERS)[number];
  readonly translate: boolean;
  readonly targetLang: string;
}

/**
 * A stored config object, as `ctx.set` sees it.
 *
 * Defaults are part of the schema, so the first write of any key stores all of
 * them: a config file that names only `translate` still round-trips through the
 * schema with `targetLang` and `provider` filled in.
 */
export const configSchema = z.object({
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
 * component must never ask a provider id that does not exist.
 */
export const readConfig = (ctx: ConfigReader): SyncedLyricsConfig => {
  const provider = ctx.get<unknown>(PROVIDER_PATH);
  const translate = ctx.get<unknown>(TRANSLATE_PATH);
  const targetLang = ctx.get<unknown>(TARGET_LANG_PATH);

  return {
    provider: PROVIDERS.find((id) => id === provider) ?? DEFAULT_PROVIDER,
    targetLang: isLanguageCode(targetLang) ? targetLang : DEFAULT_TARGET_LANG,
    translate: translate === true,
  };
};
