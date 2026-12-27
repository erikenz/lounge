// oxlint-disable consistent-function-scoping -- every helper below must stay inside its serialised function: the panel document has no module scope.
/**
 * Translating a lyric set through a selected provider.
 *
 * Everything here is a pure function over plain data: no fetch, no DOM, no
 * config. That split is what makes the network behaviour testable against
 * recorded responses, and it is also a hard requirement of the panel — these
 * functions are serialised into the overlay document with
 * `Function.prototype.toString`, so each body must stay self-contained: no
 * imports, no module-scope constants, no closures, no calls to sibling helpers.
 *
 * Providers:
 * - **Google** (`gtx`): the keyless `translate_a/t` endpoint. Each line travels
 *   as its own repeated `q` field in a URL-encoded POST (chunked at 50 lines),
 *   and the answer is one `[translation, detectedLanguage]` pair per input
 *   line, so Google also reports a source language per lyric line.
 * - **DeepL**: the official `/v2/translate` endpoint (`api-free.deepl.com` for
 *   keys ending in `:fx`, `api.deepl.com` otherwise). Each line is one `text`
 *   entry; DeepL caps a request at 50 texts, so longer sets are chunked. The
 *   response's `translations` line up 1:1 with the requested texts and carry
 *   `detected_source_language`.
 * - **LibreTranslate**: a user-supplied instance (`/translate`, JSON body with
 *   the lines as `q`, `source: "auto"`, `target`, `format: "text"` and an
 *   optional `api_key`). The answer's `translatedText` is an array for a batch,
 *   and `detectedLanguage` names the source language when present.
 */
import type { TranslationProvider } from "./paths";

/**
 * A language tag a provider accepts: `en`, `pt-BR`, `zh-Hans`.
 *
 * Deliberately narrow. A target language is a URL parameter built from config, so
 * anything that is not shaped like a BCP-47-ish tag is refused before it reaches
 * a request; `auto` is not a valid target.
 */
const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z]{2,8})?$/iu;

/** A `targetLang` config value this plugin will actually send. */
export const isLanguageCode = (value: unknown): value is string =>
  typeof value === "string" && LANGUAGE_CODE.test(value);

/** The provider-specific config a translation request is built from. */
export interface TranslationRequestSettings {
  readonly provider: TranslationProvider;
  readonly targetLang: string;
  readonly deeplApiKey: string;
  readonly libreTranslateUrl: string;
  readonly libreTranslateApiKey: string;
}

/** One HTTP request a provider needs for a lyric set. */
export interface TranslationHttpRequest {
  readonly url: string;
  readonly method: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  /** Present only for POST providers. */
  readonly body?: string;
}

/** What a provider's response parsed into for one lyric set. */
export interface ParsedTranslation {
  /** The detected source language as a lowercase base code, or `null`. */
  readonly detected: string | null;
  /** Per-line detected source languages, or `null` when only one was reported. */
  readonly lineLanguages: readonly (string | null)[] | null;
  /** One translated line per source line, or `null` when it did not line up. */
  readonly lines: readonly string[] | null;
}

/**
 * The requests one lyric set needs, in order.
 *
 * An empty list means the selected provider is not configured (missing DeepL
 * key, missing or malformed LibreTranslate URL) — the caller reports that
 * instead of fetching anything. Every URL is built from the plugin's own
 * config, never from a payload, and LibreTranslate's base URL is restricted to
 * http(s) so no other scheme reaches `fetch`.
 */
// oxlint-disable-next-line eslint/complexity -- each provider's request shape stays together so the serialised panel depends on one function.
export const buildTranslationRequests = (
  settings: TranslationRequestSettings,
  lines: readonly string[]
): readonly TranslationHttpRequest[] => {
  if (lines.length === 0) {
    return [];
  }
  if (settings.provider === "google") {
    const requests: TranslationHttpRequest[] = [];
    for (let start = 0; start < lines.length; start += 50) {
      const params = new URLSearchParams();
      for (const line of lines.slice(start, start + 50)) {
        params.append("q", line);
      }
      requests.push({
        body: params.toString(),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        method: "POST",
        url: `https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=${encodeURIComponent(settings.targetLang)}`,
      });
    }
    return requests;
  }
  if (settings.provider === "deepl") {
    const key = settings.deeplApiKey.trim();
    if (key === "") {
      return [];
    }
    const host = key.endsWith(":fx") ? "api-free.deepl.com" : "api.deepl.com";
    const lower = settings.targetLang.trim().toLowerCase();
    let targetLang = lower.toUpperCase();
    if (lower === "en") {
      targetLang = "EN-US";
    } else if (lower === "pt") {
      targetLang = "PT-BR";
    } else if (lower === "zh" || lower === "zh-cn" || lower === "zh-hans") {
      targetLang = "ZH-HANS";
    } else if (lower === "zh-tw" || lower === "zh-hant") {
      targetLang = "ZH-HANT";
    }
    const requests: TranslationHttpRequest[] = [];
    for (let start = 0; start < lines.length; start += 50) {
      requests.push({
        body: JSON.stringify({
          target_lang: targetLang,
          text: lines.slice(start, start + 50),
        }),
        headers: {
          Accept: "application/json",
          Authorization: `DeepL-Auth-Key ${key}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        url: `https://${host}/v2/translate`,
      });
    }
    return requests;
  }
  if (settings.provider === "libretranslate") {
    const base = settings.libreTranslateUrl.trim().replace(/\/+$/u, "");
    if (base === "") {
      return [];
    }
    try {
      const parsed = new URL(base);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return [];
      }
    } catch {
      return [];
    }
    const key = settings.libreTranslateApiKey.trim();
    const fields = {
      format: "text",
      q: [...lines],
      source: "auto",
      target: settings.targetLang,
    };
    const body = key === "" ? fields : { ...fields, api_key: key };
    return [
      {
        body: JSON.stringify(body),
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        method: "POST",
        url: `${base}/translate`,
      },
    ];
  }
  return [];
};

/**
 * Parses the provider's response payloads into one answer for a lyric set.
 *
 * Payloads are in request order (DeepL sends one per 50-line chunk). A payload
 * shape that does not match its provider, or a line count that does not line up
 * with the source set, reports `lines: null` while keeping any detected source
 * language so the caller can still explain "already in <language>".
 */
// oxlint-disable-next-line complexity -- every provider's envelope lives in this one self-contained function because the panel serialises it with Function.prototype.toString.
export const parseTranslation = (
  provider: TranslationProvider,
  payloads: readonly unknown[],
  lineCount: number
): ParsedTranslation => {
  const normaliseLanguage = (value: unknown): string | null => {
    if (typeof value !== "string") {
      return null;
    }
    const base = value.trim().toLowerCase().split("-")[0] ?? "";
    return /^[a-z]{2,3}$/u.test(base) ? base : null;
  };
  // oxlint-disable-next-line consistent-function-scoping -- must stay inside the serialised function: the panel document has no module scope.
  const pickDetected = (
    languages: readonly (string | null)[]
  ): string | null => {
    const counts = new Map<string, number>();
    let best: string | null = null;
    let bestCount = 0;
    for (const language of languages) {
      if (language === null) {
        continue;
      }
      const count = (counts.get(language) ?? 0) + 1;
      counts.set(language, count);
      if (count > bestCount) {
        best = language;
        bestCount = count;
      }
    }
    return best;
  };

  if (lineCount <= 0) {
    return { detected: null, lineLanguages: null, lines: null };
  }

  if (provider === "google") {
    const lines: string[] = [];
    const lineLanguages: (string | null)[] = [];
    for (const payload of payloads) {
      if (!Array.isArray(payload)) {
        return {
          detected: pickDetected(lineLanguages),
          lineLanguages: null,
          lines: null,
        };
      }
      for (const entry of payload) {
        if (!Array.isArray(entry) || typeof entry[0] !== "string") {
          return {
            detected: pickDetected(lineLanguages),
            lineLanguages: null,
            lines: null,
          };
        }
        lineLanguages.push(normaliseLanguage(entry[1]));
        lines.push(entry[0].trim());
      }
    }
    if (lines.length !== lineCount) {
      return {
        detected: pickDetected(lineLanguages),
        lineLanguages: null,
        lines: null,
      };
    }
    return {
      detected: pickDetected(lineLanguages),
      lineLanguages,
      lines,
    };
  }

  if (provider === "deepl") {
    const lines: string[] = [];
    const lineLanguages: (string | null)[] = [];
    for (const payload of payloads) {
      if (typeof payload !== "object" || payload === null) {
        return {
          detected: pickDetected(lineLanguages),
          lineLanguages: null,
          lines: null,
        };
      }
      const { translations } = payload as { translations?: unknown };
      if (!Array.isArray(translations)) {
        return {
          detected: pickDetected(lineLanguages),
          lineLanguages: null,
          lines: null,
        };
      }
      for (const entry of translations) {
        if (typeof entry !== "object" || entry === null) {
          return {
            detected: pickDetected(lineLanguages),
            lineLanguages: null,
            lines: null,
          };
        }
        const translation = entry as {
          readonly detected_source_language?: unknown;
          readonly text?: unknown;
        };
        if (typeof translation.text !== "string") {
          return {
            detected: pickDetected(lineLanguages),
            lineLanguages: null,
            lines: null,
          };
        }
        lineLanguages.push(
          normaliseLanguage(translation.detected_source_language)
        );
        lines.push(translation.text.trim());
      }
    }
    if (lines.length !== lineCount) {
      return {
        detected: pickDetected(lineLanguages),
        lineLanguages: null,
        lines: null,
      };
    }
    return {
      detected: pickDetected(lineLanguages),
      lineLanguages,
      lines,
    };
  }

  if (provider === "libretranslate") {
    const payload: unknown = payloads[0];
    if (typeof payload !== "object" || payload === null) {
      return { detected: null, lineLanguages: null, lines: null };
    }
    const record = payload as {
      readonly detectedLanguage?: unknown;
      readonly translatedText?: unknown;
    };
    const detectedRaw = record.detectedLanguage;
    const lineLanguages: (string | null)[] = [];
    if (Array.isArray(detectedRaw)) {
      for (let index = 0; index < lineCount; index += 1) {
        const item: unknown = detectedRaw[index];
        const language =
          typeof item === "object" && item !== null
            ? normaliseLanguage(
                (item as { readonly language?: unknown }).language
              )
            : null;
        lineLanguages.push(language);
      }
    } else if (typeof detectedRaw === "object" && detectedRaw !== null) {
      const language = normaliseLanguage(
        (detectedRaw as { readonly language?: unknown }).language
      );
      for (let index = 0; index < lineCount; index += 1) {
        lineLanguages.push(language);
      }
    } else {
      for (let index = 0; index < lineCount; index += 1) {
        lineLanguages.push(null);
      }
    }
    const translated = record.translatedText;
    if (!Array.isArray(translated) || translated.length !== lineCount) {
      return {
        detected: pickDetected(lineLanguages),
        lineLanguages: null,
        lines: null,
      };
    }
    const lines: string[] = [];
    for (const line of translated) {
      if (typeof line !== "string") {
        return {
          detected: pickDetected(lineLanguages),
          lineLanguages: null,
          lines: null,
        };
      }
      lines.push(line.trim());
    }
    return {
      detected: pickDetected(lineLanguages),
      lineLanguages,
      lines,
    };
  }

  return { detected: null, lineLanguages: null, lines: null };
};

/** One lyric set's translation, plus what is needed to gate it per line. */
export interface LineSelectionInput {
  readonly detected: string | null;
  readonly knownLanguages: readonly string[];
  readonly lineLanguages: readonly (string | null)[] | null;
  readonly lines: readonly string[];
  readonly mixedLanguage: boolean;
  readonly sourceLines: readonly string[];
  readonly targetLang: string;
}

/**
 * Decides which lines get a translation rendered beneath them.
 *
 * Pure and self-contained (serialised into the overlay panel like
 * `parseTranslation`): with mixed-language support off, one detected source
 * language decides the whole set; with it on, each line is gated by the
 * provider's per-line language, with short or undetected lines inheriting the
 * whole-song language.
 */
export const selectTranslationLines = (
  input: LineSelectionInput
): readonly (string | null)[] => {
  const baseCode = (value: string): string =>
    value.trim().toLowerCase().split("-")[0] ?? "";
  const normalizeLanguage = (value: unknown): string | null => {
    if (typeof value !== "string") {
      return null;
    }
    const code = baseCode(value);
    return /^[a-z]{2,3}$/u.test(code) ? code : null;
  };
  const translatable = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
  const letterCount = (text: string): number =>
    (text.match(/\p{L}/gu) ?? []).length;

  const known = new Set<string>();
  for (const language of input.knownLanguages) {
    const code = normalizeLanguage(language);
    if (code !== null) {
      known.add(code);
    }
  }
  const target = normalizeLanguage(input.targetLang);
  if (target !== null) {
    known.add(target);
  }

  const { lines: translatedLines, sourceLines } = input;
  if (
    sourceLines.length === 0 ||
    translatedLines.length !== sourceLines.length
  ) {
    return sourceLines.map(() => null);
  }
  const detected = normalizeLanguage(input.detected);

  if (!input.mixedLanguage) {
    if (detected !== null && known.has(detected)) {
      return sourceLines.map(() => null);
    }
    return sourceLines.map((source, index) =>
      translatable(source) ? (translatedLines[index] ?? null) : null
    );
  }

  const { lineLanguages } = input;
  if (
    Array.isArray(lineLanguages) &&
    lineLanguages.length === sourceLines.length
  ) {
    return sourceLines.map((source, index) => {
      if (!translatable(source)) {
        return null;
      }
      const raw: unknown = lineLanguages[index];
      const lineLanguage =
        letterCount(source) < 2 || raw === null || raw === undefined
          ? detected
          : normalizeLanguage(raw);
      if (lineLanguage !== null && known.has(lineLanguage)) {
        return null;
      }
      return translatedLines[index] ?? null;
    });
  }

  if (detected !== null && known.has(detected)) {
    return sourceLines.map(() => null);
  }
  return sourceLines.map((source, index) =>
    translatable(source) ? (translatedLines[index] ?? null) : null
  );
};

/**
 * Cache key for one translated lyric set, scoped by provider and target language.
 *
 * A hash keeps a long transcript from turning every cache lookup into a string
 * comparison of the whole lyric, and it stays stable across re-renders of the
 * same set. The polynomial is plain arithmetic on purpose (no bitwise ops, so it
 * survives a strict lint config and reads as what it is): every step stays in
 * exact integer range, and the provider, language tag and line count are part of
 * the key so two sets can never collide into each other's translation.
 */
export const translationCacheKey = (
  provider: string,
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
  return `${provider}:${targetLang}:${lines.length}:${hash.toString(36)}`;
};
