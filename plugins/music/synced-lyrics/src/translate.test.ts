import { describe, expect, it } from "vitest";

import {
  collectDetectedLanguage,
  collectTranslatedText,
  isLanguageCode,
  splitTranslatedLines,
  translateUrl,
  translationCacheKey,
} from "./translate";

/**
 * A recorded `dt=t` answer for `q=Hello, world\nGoodbye` (sl=auto, tl=es).
 *
 * Two segments, one per source line, each chunk ending in the newline that
 * separated the lines; `[1]` is the source text and the trailing numbers are the
 * endpoint's own bookkeeping, which none of this code reads.
 */
const RECORDED_RESPONSE: unknown = [
  [
    ["Hola, mundo\n", "Hello, world\n", null, null, 10],
    ["Adiós", "Goodbye", null, null, 10],
  ],
  null,
  "en",
  0.98,
];

describe(translateUrl, () => {
  it("encodes the target language and the joined text", () => {
    const url = new URL(translateUrl("pt-BR", "a & b\nc/d"));

    expect(url.origin).toBe("https://translate.googleapis.com");
    expect(url.searchParams.get("client")).toBe("gtx");
    expect(url.searchParams.get("sl")).toBe("auto");
    expect(url.searchParams.get("tl")).toBe("pt-BR");
    expect(url.searchParams.get("dt")).toBe("t");
    expect(url.searchParams.get("q")).toBe("a & b\nc/d");
  });
});

describe(collectTranslatedText, () => {
  it("joins the translated chunks of a recorded response", () => {
    expect(collectTranslatedText(RECORDED_RESPONSE)).toBe("Hola, mundo\nAdiós");
  });

  it("rejects a payload that is not a segment list", () => {
    for (const payload of [
      null,
      undefined,
      "text",
      {},
      [],
      [[["ok"]]].length === 0 ? [] : [null],
      [[[42, "source"]]],
      [[null]],
    ]) {
      expect(collectTranslatedText(payload)).toBeNull();
    }
  });
});

describe(collectDetectedLanguage, () => {
  it("reads the detected source language of a recorded answer", () => {
    expect(collectDetectedLanguage(RECORDED_RESPONSE)).toBe("en");
  });

  it("reduces a regional tag to its base code", () => {
    expect(collectDetectedLanguage([[], null, "PT-BR"])).toBe("pt");
  });

  it("reports nothing when the envelope carries no usable code", () => {
    for (const payload of [
      null,
      undefined,
      "es",
      {},
      [],
      [[], null],
      [[], null, 42],
      [[], null, "español"],
    ]) {
      expect(collectDetectedLanguage(payload)).toBeNull();
    }
  });
});

describe(splitTranslatedLines, () => {
  it("splits a joined translation back into one line per source line", () => {
    const joined = "Hola, mundo\nAdiós\n";

    expect(splitTranslatedLines(joined, 2)).toStrictEqual([
      "Hola, mundo",
      "Adiós",
    ]);
  });

  it("refuses a mapping that is not one to one", () => {
    const joined = "Hola, mundo\nAdiós\n";

    expect(splitTranslatedLines(joined, 3)).toBeNull();
    expect(splitTranslatedLines("Hola mundo\nAdiós", 1)).toBeNull();
  });

  it("refuses an empty lyric set", () => {
    expect(splitTranslatedLines("anything", 0)).toBeNull();
    expect(splitTranslatedLines("anything", -1)).toBeNull();
  });

  it("keeps empty lines that were in the source", () => {
    expect(splitTranslatedLines("uno\n\ntres\n", 3)).toStrictEqual([
      "uno",
      "",
      "tres",
    ]);
  });
});

describe(translationCacheKey, () => {
  it("is stable for the same lines and language", () => {
    const lines = ["one", "two"];

    expect(translationCacheKey("es", lines)).toBe(
      translationCacheKey("es", [...lines])
    );
  });

  it("separates languages, line boundaries and line counts", () => {
    const key = translationCacheKey("es", ["ab", "c"]);
    const keys = new Set([
      key,
      translationCacheKey("pt", ["ab", "c"]),
      translationCacheKey("es", ["a", "bc"]),
      translationCacheKey("es", ["abc"]),
    ]);

    expect(keys.size).toBe(4);
  });

  it("names the language and the line count so a stale entry is obvious", () => {
    expect(translationCacheKey("pt-BR", ["a", "b"])).toMatch(/^pt-BR:2:/u);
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
