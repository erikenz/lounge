/**
 * Translating a lyric set in the main process, instead of in a page.
 *
 * The overlay panel used to fetch the translation itself — it is a `data:`
 * document with its own origin and no CSP, so that was free. The in-page layer
 * is not: it runs inside YouTube's page, whose `Content-Security-Policy` governs
 * every request that page makes, and the translation hosts are not on it.
 * Shipping the translation from here removes the question entirely: the injected
 * script performs no request at all, and the translation hosts are reached from
 * the main process, where the plugin's own code owns the decision (see the
 * README's privacy note).
 *
 * The pure pieces (`./translate`) are shared between this path and the overlay
 * panel: request building per provider, payload parsing, and the cache key. What
 * is new here is the flow around them — one request (or one per 50-line DeepL
 * chunk) per lyric set, a bounded in-memory answer cache, per-line gating for
 * mixed-language songs, and the status lines the UI explains when a set could
 * not be translated.
 */
import type { TranslationProvider } from "./paths";
import type { LyricsFetch } from "./provider";
import { isKnownLanguage } from "./row-view";
import type { LyricRow } from "./row-view";
import {
  buildTranslationRequests,
  parseTranslation,
  selectTranslationLines,
  translationCacheKey,
} from "./translate";
import type { TranslationRequestSettings } from "./translate";

/** How long one translation may take before the original text stands. */
export const TRANSLATE_TIMEOUT_MS = 5000;

/** Remembered answers; a replay of a translated set costs no request. */
export const MAX_TRANSLATIONS = 50;

/** The slice of the config translation reads. */
export interface TranslationConfig {
  readonly knownLanguages: readonly string[];
  readonly targetLang: string;
  readonly translate: boolean;
  readonly translateMixedLanguage: boolean;
  readonly translationProvider: TranslationProvider;
  readonly deeplApiKey: string;
  readonly libreTranslateUrl: string;
  readonly libreTranslateApiKey: string;
}

/** One remembered translate answer: what the source was, and the split lines. */
export interface TranslationAnswer {
  readonly detected: string | null;
  readonly lineLanguages: readonly (string | null)[] | null;
  readonly lines: readonly string[];
}

export interface TranslateRowsOptions {
  /** Shared across calls by the caller, so a replay is served from memory. */
  readonly cache?: Map<string, TranslationAnswer>;
  readonly fetch?: LyricsFetch;
  readonly timeoutMs?: number;
}

/** What came back: the rows to render, and the one line of explanation. */
export interface TranslatedRows {
  readonly rows: readonly LyricRow[];
  readonly status: string;
}

/** Puts the original rows back on screen when there is no usable translation. */
const untranslated = (
  rows: readonly LyricRow[],
  status: string
): TranslatedRows => ({ rows, status });

/** The request settings the config carries, in the shape `./translate` reads. */
const requestSettings = (
  config: TranslationConfig
): TranslationRequestSettings => ({
  deeplApiKey: config.deeplApiKey,
  libreTranslateApiKey: config.libreTranslateApiKey,
  libreTranslateUrl: config.libreTranslateUrl,
  provider: config.translationProvider,
  targetLang: config.targetLang,
});

/**
 * Rows with their translations, and the line that explains the outcome.
 *
 * Never throws: the layer shows the lyrics either way, and a translation that
 * failed is a note under the list, not an empty panel.
 */
export const translateRows = async (
  rows: readonly LyricRow[],
  config: TranslationConfig,
  options: TranslateRowsOptions = {}
): Promise<TranslatedRows> => {
  if (!config.translate || rows.length === 0) {
    return untranslated(rows, "");
  }
  const fetchLyrics = options.fetch;
  if (fetchLyrics === undefined) {
    return untranslated(rows, "Translation unavailable");
  }

  const { cache } = options;
  const texts = rows.map((row) => row.text);
  const key = translationCacheKey(
    config.translationProvider,
    config.targetLang,
    texts
  );

  const render = (answer: TranslationAnswer): TranslatedRows => {
    const translations = selectTranslationLines({
      detected: answer.detected,
      knownLanguages: config.knownLanguages,
      lineLanguages: answer.lineLanguages,
      lines: answer.lines,
      mixedLanguage: config.translateMixedLanguage,
      sourceLines: texts,
      targetLang: config.targetLang,
    });
    return {
      rows: rows.map((row, index) => ({
        ...row,
        translation: translations[index] ?? null,
      })),
      status: "",
    };
  };

  const remembered = cache?.get(key);
  if (remembered !== undefined) {
    return render(remembered);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, options.timeoutMs ?? TRANSLATE_TIMEOUT_MS);

  try {
    const requests = buildTranslationRequests(requestSettings(config), texts);
    if (requests.length === 0) {
      return untranslated(
        rows,
        "Translation unavailable (check translation settings)"
      );
    }
    const responses = await Promise.all(
      requests.map((request) =>
        fetchLyrics(request.url, {
          body: request.body,
          headers: request.headers,
          method: request.method,
          signal: controller.signal,
        })
      )
    );
    for (const response of responses) {
      if (!response.ok) {
        return untranslated(
          rows,
          `Translation unavailable (HTTP ${response.status})`
        );
      }
    }
    const payloads: unknown[] = await Promise.all(
      responses.map((response) => response.json())
    );
    const parsed = parseTranslation(
      config.translationProvider,
      payloads,
      rows.length
    );
    const { detected, lineLanguages, lines } = parsed;
    if (lines === null) {
      if (
        detected !== null &&
        isKnownLanguage(detected, config.knownLanguages, config.targetLang)
      ) {
        return untranslated(rows, "");
      }
      return untranslated(
        rows,
        "Translation did not line up; showing the original text"
      );
    }
    const answer: TranslationAnswer = { detected, lineLanguages, lines };
    // Remembered either way: a later set may have a different known-language
    // setting, and the translation is what makes the answer reusable.
    if (cache !== undefined) {
      cache.set(key, answer);
      for (const oldest of cache.keys()) {
        if (cache.size <= MAX_TRANSLATIONS) {
          break;
        }
        cache.delete(oldest);
      }
    }
    return render(answer);
  } catch {
    return untranslated(rows, "Translation failed; showing the original text");
  } finally {
    clearTimeout(timer);
  }
};
