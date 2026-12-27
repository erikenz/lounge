import { describe, expect, it } from "vitest";

import {
  buildTranslationRequests,
  isLanguageCode,
  parseTranslation,
  selectTranslationLines,
  translationCacheKey,
} from "./translate";
import type { TranslationRequestSettings } from "./translate";

/**
 * A recorded `translate_a/t` answer for `q=Hello, world` and `q=Goodbye`
 * (sl=auto, tl=es): one `[translation, detectedLanguage]` pair per line.
 */
const RECORDED_RESPONSE: unknown = [
  ["Hola, mundo", "en"],
  ["Adiós", "en"],
];

const google: TranslationRequestSettings = {
  deeplApiKey: "",
  libreTranslateApiKey: "",
  libreTranslateUrl: "",
  provider: "google",
  targetLang: "pt-BR",
};

const deepl = (key: string): TranslationRequestSettings => ({
  deeplApiKey: key,
  libreTranslateApiKey: "",
  libreTranslateUrl: "",
  provider: "deepl",
  targetLang: "de",
});

const libre = (url: string, key = ""): TranslationRequestSettings => ({
  deeplApiKey: "",
  libreTranslateApiKey: key,
  libreTranslateUrl: url,
  provider: "libretranslate",
  targetLang: "es",
});

describe(buildTranslationRequests, () => {
  it("builds the keyless Google per-line request", () => {
    const requests = buildTranslationRequests(google, ["a & b", "c/d"]);

    expect(requests).toHaveLength(1);

    const [request] = requests;

    expect(request?.method).toBe("POST");
    expect(request?.headers).toMatchObject({
      "Content-Type": "application/x-www-form-urlencoded",
    });

    const url = new URL(request?.url ?? "");

    expect(url.origin).toBe("https://translate.googleapis.com");
    expect(url.pathname).toBe("/translate_a/t");
    expect(url.searchParams.get("client")).toBe("gtx");
    expect(url.searchParams.get("sl")).toBe("auto");
    expect(url.searchParams.get("tl")).toBe("pt-BR");

    const form = new URLSearchParams(request?.body ?? "");

    expect(form.getAll("q")).toStrictEqual(["a & b", "c/d"]);
  });

  it("chunks Google requests at 50 lines in order", () => {
    const lines = Array.from({ length: 120 }, (_, index) => `line ${index}`);
    const requests = buildTranslationRequests(google, lines);

    expect(requests).toHaveLength(3);

    const bodies = requests.map((request) =>
      new URLSearchParams(request.body ?? "").getAll("q")
    );

    expect(bodies).toStrictEqual([
      lines.slice(0, 50),
      lines.slice(50, 100),
      lines.slice(100, 120),
    ]);
  });

  it("builds DeepL requests from the key and maps target languages", () => {
    const [request] = buildTranslationRequests(deepl("secret-key"), ["one"]);

    expect(request?.method).toBe("POST");
    expect(request?.url).toBe("https://api.deepl.com/v2/translate");
    expect(request?.headers).toMatchObject({
      Authorization: "DeepL-Auth-Key secret-key",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(request?.body ?? "{}")).toStrictEqual({
      target_lang: "DE",
      text: ["one"],
    });

    const [free] = buildTranslationRequests(deepl("secret-key:fx"), ["one"]);

    expect(free?.url).toBe("https://api-free.deepl.com/v2/translate");

    for (const [targetLang, expected] of [
      ["en", "EN-US"],
      ["en-gb", "EN-GB"],
      ["pt", "PT-BR"],
      ["pt-pt", "PT-PT"],
      ["zh-cn", "ZH-HANS"],
      ["zh-tw", "ZH-HANT"],
      ["de", "DE"],
    ] as const) {
      const [mapped] = buildTranslationRequests({ ...deepl("k"), targetLang }, [
        "one",
      ]);

      expect(JSON.parse(mapped?.body ?? "{}")).toStrictEqual({
        target_lang: expected,
        text: ["one"],
      });
    }
  });

  it("chunks DeepL requests at 50 lines in order", () => {
    const lines = Array.from({ length: 120 }, (_, index) => `line ${index}`);
    const requests = buildTranslationRequests(deepl("k"), lines);

    expect(requests).toHaveLength(3);

    const bodies: unknown[] = [];
    for (const request of requests) {
      const body: unknown = JSON.parse(request.body ?? "{}");
      bodies.push(body);
    }

    expect(bodies).toStrictEqual([
      { target_lang: "DE", text: lines.slice(0, 50) },
      { target_lang: "DE", text: lines.slice(50, 100) },
      { target_lang: "DE", text: lines.slice(100, 120) },
    ]);
  });

  it("omits translation requests when the selected provider is not configured", () => {
    expect(buildTranslationRequests(deepl(""), ["one"])).toStrictEqual([]);
    expect(buildTranslationRequests(libre(""), ["one"])).toStrictEqual([]);
    expect(buildTranslationRequests(libre("not a url"), ["one"])).toStrictEqual(
      []
    );
    expect(
      buildTranslationRequests(libre("ftp://example.com"), ["one"])
    ).toStrictEqual([]);
    expect(buildTranslationRequests(google, [])).toStrictEqual([]);
  });

  it("builds a LibreTranslate request from the instance URL", () => {
    const [request] = buildTranslationRequests(
      libre("http://localhost:5000/", "api-key"),
      ["one", "two"]
    );

    expect(request?.method).toBe("POST");
    expect(request?.url).toBe("http://localhost:5000/translate");
    expect(request?.headers).toMatchObject({
      "Content-Type": "application/json",
    });
    expect(JSON.parse(request?.body ?? "{}")).toStrictEqual({
      api_key: "api-key",
      format: "text",
      q: ["one", "two"],
      source: "auto",
      target: "es",
    });

    const [noKey] = buildTranslationRequests(libre("https://lt.example"), [
      "one",
    ]);

    expect(JSON.parse(noKey?.body ?? "{}")).toStrictEqual({
      format: "text",
      q: ["one"],
      source: "auto",
      target: "es",
    });
  });
});

describe(parseTranslation, () => {
  it("parses a recorded Google response into one line per source line", () => {
    const parsed = parseTranslation("google", [RECORDED_RESPONSE], 2);

    expect(parsed.lines).toStrictEqual(["Hola, mundo", "Adiós"]);
    expect(parsed.detected).toBe("en");
    expect(parsed.lineLanguages).toStrictEqual(["en", "en"]);
  });

  it("reduces a regional Google detected tag to its base code", () => {
    const parsed = parseTranslation("google", [[["", "PT-BR"]]], 1);

    expect(parsed.detected).toBe("pt");
    expect(parsed.lineLanguages).toStrictEqual(["pt"]);
  });

  it("refuses a Google mapping that is not one to one", () => {
    const parsed = parseTranslation("google", [[["uno", "en"]]], 3);

    expect(parsed.lines).toBeNull();
    expect(parsed.detected).toBe("en");
  });

  it("keeps empty lines that were in the source", () => {
    const payload = [
      ["uno", "es"],
      ["", "es"],
      ["tres", "es"],
    ];

    expect(parseTranslation("google", [payload], 3).lines).toStrictEqual([
      "uno",
      "",
      "tres",
    ]);
  });

  it("reports no detected language when a Google line omits it", () => {
    const parsed = parseTranslation("google", [[["uno", null]]], 1);

    expect(parsed.detected).toBeNull();
    expect(parsed.lineLanguages).toStrictEqual([null]);
  });

  it("rejects a Google payload that is not a pair list", () => {
    for (const payload of [
      null,
      undefined,
      "text",
      {},
      [],
      [null],
      [{}],
      [[42, "source"]],
    ]) {
      expect(parseTranslation("google", [payload], 1).lines).toBeNull();
    }
  });

  it("refuses non-positive line counts", () => {
    expect(parseTranslation("google", [RECORDED_RESPONSE], 0).lines).toBeNull();
    expect(
      parseTranslation("google", [RECORDED_RESPONSE], -1).lines
    ).toBeNull();
  });

  it("parses DeepL responses and joins chunk payloads", () => {
    const first = {
      translations: [
        { detected_source_language: "EN", text: "eins" },
        { detected_source_language: "EN", text: "zwei" },
      ],
    };
    const second = {
      translations: [{ detected_source_language: "EN", text: "drei" }],
    };
    const parsed = parseTranslation("deepl", [first, second], 3);

    expect(parsed.lines).toStrictEqual(["eins", "zwei", "drei"]);
    expect(parsed.detected).toBe("en");
    expect(parsed.lineLanguages).toStrictEqual(["en", "en", "en"]);
  });

  it("keeps each DeepL line's detected source language", () => {
    const parsed = parseTranslation(
      "deepl",
      [
        {
          translations: [
            { detected_source_language: "EN", text: "Hello" },
            { detected_source_language: "JA", text: "Hello" },
          ],
        },
      ],
      2
    );

    expect(parsed.detected).toBe("en");
    expect(parsed.lineLanguages).toStrictEqual(["en", "ja"]);
  });

  it("refuses a DeepL line count mismatch or bad envelope", () => {
    const one = {
      translations: [{ detected_source_language: "EN", text: "eins" }],
    };

    expect(parseTranslation("deepl", [one], 2).lines).toBeNull();
    expect(parseTranslation("deepl", [null], 1).lines).toBeNull();
    expect(
      parseTranslation("deepl", [{ translations: [{ text: 42 }] }], 1).lines
    ).toBeNull();
    expect(
      parseTranslation("deepl", [{ translations: "nope" }], 1).lines
    ).toBeNull();
  });

  it("parses a LibreTranslate batch response with detected language", () => {
    const parsed = parseTranslation(
      "libretranslate",
      [
        {
          detectedLanguage: [
            { confidence: 90, language: "en" },
            { confidence: 90, language: "en" },
          ],
          translatedText: ["uno", "dos"],
        },
      ],
      2
    );

    expect(parsed.lines).toStrictEqual(["uno", "dos"]);
    expect(parsed.detected).toBe("en");
    expect(parsed.lineLanguages).toStrictEqual(["en", "en"]);

    const singleton = parseTranslation(
      "libretranslate",
      [
        {
          detectedLanguage: { confidence: 80, language: "fr" },
          translatedText: ["bonjour"],
        },
      ],
      1
    );

    expect(singleton.detected).toBe("fr");
    expect(singleton.lineLanguages).toStrictEqual(["fr"]);
  });

  it("refuses a LibreTranslate string response or count mismatch", () => {
    expect(
      parseTranslation("libretranslate", [{ translatedText: "uno" }], 1).lines
    ).toBeNull();
    expect(
      parseTranslation("libretranslate", [{ translatedText: ["uno"] }], 2).lines
    ).toBeNull();
    expect(parseTranslation("libretranslate", [null], 1).lines).toBeNull();
  });
});

describe(selectTranslationLines, () => {
  const base = {
    detected: "en",
    knownLanguages: [] as readonly string[],
    lineLanguages: null as readonly (string | null)[] | null,
    lines: [] as readonly string[],
    mixedLanguage: true,
    sourceLines: [] as readonly string[],
    targetLang: "en",
  };

  it("uses the whole-song detected language when mixed mode is off", () => {
    expect(
      selectTranslationLines({
        ...base,
        lines: ["Hello", "Hello"],
        mixedLanguage: false,
        sourceLines: ["Hello", "こんにちは"],
      })
    ).toStrictEqual([null, null]);

    expect(
      selectTranslationLines({
        ...base,
        detected: "es",
        lines: ["Hello", "♪"],
        mixedLanguage: false,
        sourceLines: ["Hola", "♪"],
      })
    ).toStrictEqual(["Hello", null]);
  });

  it("gates each line with provider per-line languages", () => {
    expect(
      selectTranslationLines({
        ...base,
        knownLanguages: ["en"],
        lineLanguages: ["en", "ja"],
        lines: ["Hello", "Hello"],
        sourceLines: ["Hello", "こんにちは"],
      })
    ).toStrictEqual([null, "Hello"]);
  });

  it("falls back to the whole-song language for short or unknown lines", () => {
    expect(
      selectTranslationLines({
        ...base,
        detected: "en",
        knownLanguages: ["en"],
        lineLanguages: ["fr", "ja"],
        lines: ["I", "Hello"],
        sourceLines: ["I", "こんにちは"],
      })
    ).toStrictEqual([null, "Hello"]);
  });

  it("falls back to whole-song detection without per-line languages", () => {
    expect(
      selectTranslationLines({
        ...base,
        detected: "en",
        knownLanguages: ["en"],
        lineLanguages: null,
        lines: ["Hello world.", "Hello"],
        sourceLines: ["Hello world", "こんにちは"],
        targetLang: "en",
      })
    ).toStrictEqual([null, null]);
  });

  it("uses per-line languages when known languages differ from the target", () => {
    expect(
      selectTranslationLines({
        ...base,
        detected: "es",
        knownLanguages: ["en", "es"],
        lineLanguages: ["es", "ja", "ja"],
        lines: ["Hello", "Hello", "Hello"],
        sourceLines: ["Hola", "こんにちは", "こんにちは world"],
        targetLang: "en",
      })
    ).toStrictEqual([null, "Hello", "Hello"]);
  });

  it("gates same-script lines using per-line languages", () => {
    expect(
      selectTranslationLines({
        ...base,
        detected: "es",
        knownLanguages: ["en"],
        lineLanguages: ["es", "en"],
        lines: ["Hello", "Hello"],
        sourceLines: ["Hola", "Hello"],
        targetLang: "en",
      })
    ).toStrictEqual(["Hello", null]);
  });

  it("shows translations when no source language was reported", () => {
    expect(
      selectTranslationLines({
        ...base,
        detected: null,
        knownLanguages: ["en"],
        lines: ["Hola", "Hello"],
        sourceLines: ["Hello", "こんにちは"],
        targetLang: "en",
      })
    ).toStrictEqual(["Hola", "Hello"]);
  });

  it("keeps interlude markers untranslated", () => {
    expect(
      selectTranslationLines({
        ...base,
        knownLanguages: ["en"],
        lineLanguages: ["ja", "ja"],
        lines: ["♪", "Hello"],
        sourceLines: ["♪", "こんにちは"],
        targetLang: "en",
      })
    ).toStrictEqual([null, "Hello"]);
  });
});

describe(translationCacheKey, () => {
  it("is stable for the same lines, provider and language", () => {
    const lines = ["one", "two"];

    expect(translationCacheKey("google", "es", lines)).toBe(
      translationCacheKey("google", "es", [...lines])
    );
  });

  it("separates providers, languages, line boundaries and line counts", () => {
    const key = translationCacheKey("google", "es", ["ab", "c"]);
    const keys = new Set([
      key,
      translationCacheKey("deepl", "es", ["ab", "c"]),
      translationCacheKey("google", "pt", ["ab", "c"]),
      translationCacheKey("google", "es", ["a", "bc"]),
      translationCacheKey("google", "es", ["abc"]),
    ]);

    expect(keys.size).toBe(5);
  });

  it("names the provider, language and line count so a stale entry is obvious", () => {
    expect(translationCacheKey("google", "pt-BR", ["a", "b"])).toMatch(
      /^google:pt-BR:2:/u
    );
  });
});

describe(isLanguageCode, () => {
  it("accepts the tags the endpoint can target", () => {
    for (const value of ["en", "pt", "pt-BR", "zh-hans", "fil"]) {
      expect(isLanguageCode(value)).toBe(true);
    }
  });

  it("refuses anything that could not be a target language", () => {
    for (const value of ["", "auto", "english", "en ", "en_US", 42, null]) {
      expect(isLanguageCode(value)).toBe(false);
    }
  });
});
