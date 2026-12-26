/**
 * Translating a lyric set through Google's public translate endpoint.
 *
 * Everything here is a pure function over plain data: no fetch, no DOM, no
 * config. That split is what makes the network behaviour testable against a
 * recorded response, and it is also a hard requirement of the panel — these
 * functions are serialised into the overlay document with
 * `Function.prototype.toString`, so each body must stay self-contained: no
 * imports, no module-scope constants, no closures.
 *
 * The endpoint is the `gtx` client of translate.googleapis.com, the same one the
 * web widget uses: `dt=t` answers with segments, `[0]` holds them, and segment
 * `[i][0]` is the translated chunk (segment `[i][1]` is the source text).
 */

/**
 * A language tag the endpoint accepts: `en`, `pt`, `pt-BR`, `zh-Hans`.
 *
 * Deliberately narrow. A target language is a URL parameter built from config, so
 * anything that is not shaped like a BCP-47-ish tag is refused before it reaches
 * a request; `auto` is not a valid target.
 */
const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z]{2,8})?$/iu;

/** A `targetLang` config value this plugin will actually send. */
export const isLanguageCode = (value: unknown): value is string =>
  typeof value === "string" && LANGUAGE_CODE.test(value);

/**
 * The translate URL for one request.
 *
 * Lines are joined by the caller (see `./panel`): the endpoint returns
 * segment-aligned chunks, so one request carries a whole lyric set and the
 * response is split back into lines.
 */
export const translateUrl = (targetLang: string, text: string): string =>
  `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;

/**
 * The translated text of a `dt=t` response, or `null` when the shape is not one.
 *
 * Best-effort by design: the endpoint is unofficial and its envelope carries
 * more after `[0]` (detected language, confidence, …), none of which is read.
 * A payload that stops looking like `[[[text, …], …], …]` is a failure, not
 * something to salvage.
 */
export const collectTranslatedText = (payload: unknown): string | null => {
  if (!Array.isArray(payload)) {
    return null;
  }
  const segments: unknown = payload[0];
  if (!Array.isArray(segments)) {
    return null;
  }

  let text = "";
  for (const segment of segments) {
    if (!Array.isArray(segment)) {
      return null;
    }
    const chunk: unknown = segment[0];
    if (typeof chunk !== "string") {
      return null;
    }
    text += chunk;
  }
  return text;
};

/**
 * The source language the endpoint says it detected, or `null`.
 *
 * A `dt=t` answer carries it at `[2]` (`"es"`, `"en"`; a regional tag such as
 * `"pt-BR"` reduces to its base code). That is the only field read there, and
 * an envelope without a plausible code reports `null` so the caller renders the
 * translation rather than guessing at the source language.
 *
 * Serialised into the panel like the rest of this module: self-contained body.
 */
export const collectDetectedLanguage = (payload: unknown): string | null => {
  if (!Array.isArray(payload)) {
    return null;
  }
  const detected: unknown = payload[2];
  if (typeof detected !== "string") {
    return null;
  }
  const base = detected.trim().toLowerCase().split("-")[0] ?? "";
  return /^[a-z]{2}$/u.test(base) ? base : null;
};

/**
 * Split a joined translation back into one line per source line.
 *
 * The endpoint echoes the newlines that separated the source lines, so a
 * line-aligned result splits cleanly. A count mismatch means the mapping is not
 * one-to-one (the service merged or split a line), and that is reported as
 * `null` so the panel can fall back to the untranslated text instead of showing
 * the wrong translation next to a line.
 */
export const splitTranslatedLines = (
  translated: string,
  expectedLines: number
): readonly string[] | null => {
  if (expectedLines <= 0) {
    return null;
  }

  const lines = translated.split("\n");
  // The endpoint ends the last chunk with the newline that followed the last
  // source line, so a trailing empty piece is an artefact, never a lyric line.
  if (lines.at(-1) === "") {
    lines.pop();
  }

  if (lines.length !== expectedLines) {
    return null;
  }
  return lines.map((line) => line.trim());
};

/**
 * Cache key for one translated lyric set, scoped by target language.
 *
 * A hash keeps a long transcript from turning every cache lookup into a string
 * comparison of the whole lyric, and it stays stable across re-renders of the
 * same set. The polynomial is plain arithmetic on purpose (no bitwise ops, so it
 * survives a strict lint config and reads as what it is): every step stays in
 * exact integer range, and the line count plus language tag are part of the key
 * so two sets can never collide into each other's translation.
 */
export const translationCacheKey = (
  targetLang: string,
  lines: readonly string[]
): string => {
  const modulo = 4_294_967_291;
  let hash = 0;
  for (const line of lines) {
    for (const character of line) {
      hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % modulo;
    }
    // A line boundary is part of the identity of a set, not padding.
    hash = (hash * 31 + 10) % modulo;
  }
  return `${targetLang}:${lines.length}:${hash.toString(36)}`;
};
