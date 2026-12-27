/**
 * Main-world translation tests.
 *
 * The endpoint's envelope is the thing that breaks, so every case here is a
 * recorded response shape: a clean answer, an answer that names the source
 * language the listener already speaks, an answer whose line count does not line
 * up, a 500, and a socket that dies. No network, no clock, no DOM.
 */
import { describe, expect, it } from "vitest";

import type { LyricsFetch, LyricsResponse } from "./provider";
import type { LyricRow } from "./row-view";
import { MAX_TRANSLATIONS, translateRows } from "./translate-source";
import type { TranslationAnswer, TranslationConfig } from "./translate-source";

const rows: readonly LyricRow[] = [
  { startTimeMs: 0, text: "one", translation: null },
  { startTimeMs: 5000, text: "two", translation: null },
  { startTimeMs: 12_500, text: "three", translation: null },
];

const translating: TranslationConfig = {
  deeplApiKey: "",
  knownLanguages: [],
  libreTranslateApiKey: "",
  libreTranslateUrl: "",
  targetLang: "pt-BR",
  translate: true,
  translateMixedLanguage: true,
  translationProvider: "google",
};

const answer = (body: unknown, status = 200): LyricsResponse => ({
  json: () => Promise.resolve(body),
  ok: status >= 200 && status < 300,
  status,
});

/** A `translate_a/t` answer for {@link rows}, all detected as English. */
const THREE_LINES: unknown = [
  ["uno", "en"],
  ["dos", "en"],
  ["tres", "en"],
];

/** A request that never reaches a server. */
const deadFetch: LyricsFetch = () =>
  Promise.reject(new Error("socket hang up"));

const callsTo = (
  body: unknown,
  status = 200
): {
  readonly fetch: LyricsFetch;
  readonly requests: readonly {
    readonly body?: string;
    readonly method?: string;
    readonly url: string;
  }[];
  readonly urls: string[];
} => {
  const urls: string[] = [];
  const requests: { body?: string; method?: string; url: string }[] = [];
  return {
    fetch: (url, init) => {
      urls.push(url);
      requests.push({ body: init.body, method: init.method, url });
      return Promise.resolve(answer(body, status));
    },
    requests,
    urls,
  };
};

describe(translateRows, () => {
  it("does nothing while translation is off", async () => {
    const { fetch, urls } = callsTo(THREE_LINES);

    const result = await translateRows(
      rows,
      { ...translating, translate: false },
      { fetch }
    );

    expect(urls).toStrictEqual([]);
    expect(result.rows).toBe(rows);
    expect(result.status).toBe("");
  });

  it("asks one per-line request and puts the translation under each line", async () => {
    const { fetch, requests, urls } = callsTo(THREE_LINES);

    const result = await translateRows(rows, translating, { fetch });

    expect(urls).toHaveLength(1);

    const url = new URL(urls[0] ?? "");

    expect(url.origin).toBe("https://translate.googleapis.com");
    expect(url.pathname).toBe("/translate_a/t");
    expect(url.searchParams.get("tl")).toBe("pt-BR");
    expect(requests[0]?.method).toBe("POST");
    expect(
      new URLSearchParams(requests[0]?.body ?? "").getAll("q")
    ).toStrictEqual(["one", "two", "three"]);
    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      "uno",
      "dos",
      "tres",
    ]);
    // The timing is untouched: the layer is driven by the same rows.
    expect(result.rows.map((row) => row.startTimeMs)).toStrictEqual([
      0, 5000, 12_500,
    ]);
    expect(result.status).toBe("");
  });

  it("keeps the original text when the source is a language the listener knows", async () => {
    const { fetch } = callsTo(THREE_LINES);

    const result = await translateRows(
      rows,
      { ...translating, knownLanguages: ["en"] },
      { fetch }
    );

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      null,
      null,
    ]);
    expect(result.status).toBe("");
  });

  it("treats the target language itself as known", async () => {
    const { fetch } = callsTo(THREE_LINES);

    const result = await translateRows(
      rows,
      { ...translating, knownLanguages: ["en"], targetLang: "en" },
      { fetch }
    );

    expect(result.status).toBe("");
  });

  it("leaves interlude markers untranslated", async () => {
    // A record marks an instrumental break with a bare note ("♪"); the
    // service "translates" it right back, and rendering that as the row's
    // translation drew a second, dimmer note under the first (seen live).
    const { fetch } = callsTo([
      ["uno", "en"],
      ["\u266A", "en"],
      ["tres", "en"],
    ]);

    const result = await translateRows(
      [
        { startTimeMs: 0, text: "one", translation: null },
        { startTimeMs: 5000, text: "\u266A", translation: null },
        { startTimeMs: 12_500, text: "three", translation: null },
      ],
      translating,
      { fetch }
    );

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      "uno",
      null,
      "tres",
    ]);
    expect(result.status).toBe("");
  });

  it("says so when the answer does not line up with the source", async () => {
    const { fetch } = callsTo([["uno", "en"]]);

    const result = await translateRows(rows, translating, { fetch });

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      null,
      null,
    ]);
    expect(result.status).toContain("did not line up");
  });

  it("reports an HTTP failure without losing the lyrics", async () => {
    const { fetch } = callsTo(null, 503);

    const result = await translateRows(rows, translating, { fetch });

    expect(result.status).toBe("Translation unavailable (HTTP 503)");
    expect(result.rows).toHaveLength(3);
  });

  it("reports a dead socket the same way", async () => {
    const result = await translateRows(rows, translating, {
      fetch: deadFetch,
    });

    expect(result.status).toContain("Translation failed");
    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      null,
      null,
    ]);
  });

  it("has nothing to do without a lyric and without a fetch", async () => {
    const empty = await translateRows([], translating, {});
    const unavailable = await translateRows(rows, translating, {});

    expect(empty.status).toBe("");
    expect(unavailable.status).toBe("Translation unavailable");
  });

  it("sends DeepL requests with the key, mapped language and line array", async () => {
    const calls: {
      body?: string;
      headers: Readonly<Record<string, string>>;
      method?: string;
      url: string;
    }[] = [];
    const fetch: LyricsFetch = (url, init) => {
      calls.push({
        body: init.body,
        headers: init.headers,
        method: init.method,
        url,
      });
      return Promise.resolve(
        answer({
          translations: [
            { detected_source_language: "EN", text: "uno" },
            { detected_source_language: "EN", text: "dos" },
            { detected_source_language: "EN", text: "tres" },
          ],
        })
      );
    };

    const result = await translateRows(
      rows,
      {
        deeplApiKey: "key:fx",
        knownLanguages: [],
        libreTranslateApiKey: "",
        libreTranslateUrl: "",
        targetLang: "pt-BR",
        translate: true,
        translateMixedLanguage: true,
        translationProvider: "deepl",
      },
      { fetch }
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api-free.deepl.com/v2/translate");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers.Authorization).toBe("DeepL-Auth-Key key:fx");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toStrictEqual({
      target_lang: "PT-BR",
      text: ["one", "two", "three"],
    });
    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      "uno",
      "dos",
      "tres",
    ]);
    expect(result.status).toBe("");
  });

  it("sends LibreTranslate requests to the configured instance", async () => {
    const calls: { body?: string; url: string }[] = [];
    const fetch: LyricsFetch = (url, init) => {
      calls.push({ body: init.body, url });
      return Promise.resolve(
        answer({
          detectedLanguage: { confidence: 90, language: "en" },
          translatedText: ["uno", "dos", "tres"],
        })
      );
    };

    const result = await translateRows(
      rows,
      {
        deeplApiKey: "",
        knownLanguages: [],
        libreTranslateApiKey: "secret",
        libreTranslateUrl: "http://localhost:5000/",
        targetLang: "es",
        translate: true,
        translateMixedLanguage: true,
        translationProvider: "libretranslate",
      },
      { fetch }
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://localhost:5000/translate");
    expect(JSON.parse(calls[0]?.body ?? "{}")).toStrictEqual({
      api_key: "secret",
      format: "text",
      q: ["one", "two", "three"],
      source: "auto",
      target: "es",
    });
    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      "uno",
      "dos",
      "tres",
    ]);
  });

  it("reports an unconfigured provider without making a request", async () => {
    const { fetch, urls } = callsTo(THREE_LINES);

    const result = await translateRows(
      rows,
      {
        deeplApiKey: "",
        knownLanguages: [],
        libreTranslateApiKey: "",
        libreTranslateUrl: "",
        targetLang: "en",
        translate: true,
        translateMixedLanguage: true,
        translationProvider: "deepl",
      },
      { fetch }
    );

    expect(urls).toStrictEqual([]);
    expect(result.status).toContain("check translation settings");
    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      null,
      null,
    ]);
  });

  it("serves a replay from the answer cache", async () => {
    const { fetch, urls } = callsTo(THREE_LINES);
    const cache = new Map<string, TranslationAnswer>();

    await translateRows(rows, translating, { cache, fetch });
    const second = await translateRows(rows, translating, { cache, fetch });

    expect(urls).toHaveLength(1);
    expect(second.rows.map((row) => row.translation)).toStrictEqual([
      "uno",
      "dos",
      "tres",
    ]);
  });

  it("answers a known source from the cache too", async () => {
    const { fetch, urls } = callsTo(THREE_LINES);
    const cache = new Map<string, TranslationAnswer>();

    await translateRows(rows, translating, { cache, fetch });
    const known = await translateRows(
      rows,
      { ...translating, knownLanguages: ["en"] },
      { cache, fetch }
    );

    expect(urls).toHaveLength(1);
    expect(known.status).toBe("");
  });

  it("bounds the cache", async () => {
    const pairs: [string, TranslationAnswer][] = Array.from(
      { length: MAX_TRANSLATIONS + 5 },
      (_, index) => [
        `key-${index}`,
        { detected: null, lineLanguages: null, lines: [] },
      ]
    );
    const cache = new Map<string, TranslationAnswer>(pairs);
    const { fetch } = callsTo(THREE_LINES);

    // One more answer than the cap allows: the oldest entry is evicted.
    await translateRows(rows, translating, { cache, fetch });

    expect(cache.size).toBe(MAX_TRANSLATIONS);
    expect(cache.has("key-0")).toBe(false);
  });
});

const mixedGoogle = (): unknown => [
  ["Hello", "en"],
  ["Hello", "ja"],
];

const jsonFetch =
  (body: unknown): LyricsFetch =>
  () =>
    Promise.resolve(answer(body));

describe("mixed-language translation", () => {
  const mixedRows: readonly LyricRow[] = [
    { startTimeMs: 0, text: "Hello", translation: null },
    { startTimeMs: 5000, text: "こんにちは", translation: null },
  ];

  const baseConfig = {
    deeplApiKey: "",
    knownLanguages: ["en"],
    libreTranslateApiKey: "",
    libreTranslateUrl: "",
    targetLang: "en",
    translate: true,
    translateMixedLanguage: true,
    translationProvider: "google" as const,
  };

  it("shows translations only for the non-known lines on Google", async () => {
    const { fetch, urls } = callsTo(mixedGoogle());

    const result = await translateRows(mixedRows, baseConfig, { fetch });

    expect(urls).toHaveLength(1);
    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      "Hello",
    ]);
    expect(result.status).toBe("");
  });

  it("hides all translations when mixed mode is off", async () => {
    const { fetch } = callsTo(mixedGoogle());

    const result = await translateRows(
      mixedRows,
      { ...baseConfig, translateMixedLanguage: false },
      { fetch }
    );

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      null,
    ]);
    expect(result.status).toBe("");
  });

  it("uses DeepL per-line detected languages", async () => {
    const result = await translateRows(
      mixedRows,
      {
        ...baseConfig,
        deeplApiKey: "key:fx",
        translationProvider: "deepl",
      },
      {
        fetch: jsonFetch({
          translations: [
            { detected_source_language: "EN", text: "Hello" },
            { detected_source_language: "JA", text: "Hello" },
          ],
        }),
      }
    );

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      "Hello",
    ]);
    expect(result.status).toBe("");
  });

  it("uses LibreTranslate per-line detected languages", async () => {
    const result = await translateRows(
      mixedRows,
      {
        ...baseConfig,
        libreTranslateUrl: "http://localhost:5000",
        translationProvider: "libretranslate",
      },
      {
        fetch: jsonFetch({
          detectedLanguage: [
            { confidence: 90, language: "en" },
            { confidence: 90, language: "ja" },
          ],
          translatedText: ["Hello", "Hello"],
        }),
      }
    );

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      "Hello",
    ]);
    expect(result.status).toBe("");
  });

  it("gates Google lines by their own detected languages", async () => {
    const { fetch } = callsTo([
      ["Hello", "es"],
      ["Hello", "en"],
    ]);

    const result = await translateRows(
      [
        { startTimeMs: 0, text: "Hola", translation: null },
        { startTimeMs: 5000, text: "Hello", translation: null },
      ],
      baseConfig,
      { fetch }
    );

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      "Hello",
      null,
    ]);
    expect(result.status).toBe("");
  });

  it("uses Google per-line languages with multiple known languages", async () => {
    const { fetch } = callsTo([
      ["Hello", "es"],
      ["Hello", "ja"],
    ]);

    const result = await translateRows(
      [
        { startTimeMs: 0, text: "Hola", translation: null },
        { startTimeMs: 5000, text: "こんにちは", translation: null },
      ],
      { ...baseConfig, knownLanguages: ["en", "es"] },
      { fetch }
    );

    expect(result.rows.map((row) => row.translation)).toStrictEqual([
      null,
      "Hello",
    ]);
  });
});
