/**
 * Translating a lyric set in the main process, instead of in a page.
 *
 * The overlay panel used to fetch the translation itself — it is a `data:`
 * document with its own origin and no CSP, so that was free. The in-page layer
 * is not: it runs inside YouTube's page, whose `Content-Security-Policy` governs
 * every request that page makes, and `translate.googleapis.com` is not on it.
 * Shipping the translation from here removes the question entirely: the injected
 * script performs no request at all, and the one host this plugin ever talks to
 * for translation is reached from the main process, where the plugin's own code
 * owns the decision (see the README's privacy note).
 *
 * The pure pieces (`./translate`) are unchanged and shared: URL building, the
 * `dt=t` envelope readers, the split back into one line per source line, and the
 * cache key. What is new here is the flow around them — one batched request per
 * lyric set, a bounded in-memory answer cache, and the four outcomes the UI
 * explains: translated, already in a language the listener speaks, did not line
 * up, or unavailable.
 */
import type { LyricsFetch } from "./provider";
import { isKnownLanguage, isTranslatable } from "./row-view";
import type { LyricRow } from "./row-view";
import {
  collectDetectedLanguage,
  collectTranslatedText,
  splitTranslatedLines,
  translateUrl,
  translationCacheKey,
} from "./translate";

/** How long one translation may take before the original text stands. */
export const TRANSLATE_TIMEOUT_MS = 5000;

/** Remembered answers; a replay of a translated set costs no request. */
export const MAX_TRANSLATIONS = 50;

/** The slice of the config translation reads. */
export interface TranslationConfig {
  readonly knownLanguages: readonly string[];
  readonly targetLang: string;
  readonly translate: boolean;
}

/** One remembered translate answer: what the source was, and the split lines. */
export interface TranslationAnswer {
  readonly detected: string | null;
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
  const key = translationCacheKey(
    config.targetLang,
    rows.map((row) => row.text)
  );

  const render = (answer: TranslationAnswer): TranslatedRows => {
    if (
      isKnownLanguage(answer.detected, config.knownLanguages, config.targetLang)
    ) {
      // The lyrics are already in a language the listener speaks, so the
      // original rows stay as they are and only the status explains it.
      return untranslated(rows, `Already in ${answer.detected}`);
    }
    return {
      rows: rows.map((row, index) => ({
        ...row,
        // An interlude marker ("♪") is not language: whatever the service
        // echoed back for it, the row keeps showing the marker alone.
        translation: isTranslatable(row.text)
          ? (answer.lines[index] ?? null)
          : null,
      })),
      status: "",
    };
  };

  const remembered = cache?.get(key);
  if (remembered !== undefined) {
    return render(remembered);
  }

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? TRANSLATE_TIMEOUT_MS
  );

  try {
    const request = new URL(
      translateUrl(config.targetLang, rows.map((row) => row.text).join("\n"))
    );
    // One host, built from the plugin's own config — never from a payload.
    if (request.origin !== "https://translate.googleapis.com") {
      return untranslated(
        rows,
        "Translation unavailable (unexpected endpoint)"
      );
    }
    const response = await fetchLyrics(request.toString(), {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      return untranslated(
        rows,
        `Translation unavailable (HTTP ${response.status})`
      );
    }
    const payload: unknown = await response.json();
    const detected = collectDetectedLanguage(payload);
    const text = collectTranslatedText(payload);
    const lines =
      text === null ? null : splitTranslatedLines(text, rows.length);
    if (lines === null) {
      // Nothing worth caching, but a known source still explains itself.
      if (
        detected !== null &&
        isKnownLanguage(detected, config.knownLanguages, config.targetLang)
      ) {
        return untranslated(rows, `Already in ${detected}`);
      }
      return untranslated(
        rows,
        "Translation did not line up; showing the original text"
      );
    }
    const answer: TranslationAnswer = { detected, lines };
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
