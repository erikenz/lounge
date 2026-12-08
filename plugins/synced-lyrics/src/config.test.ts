import { describe, expect, it } from "vitest";

import type { ConfigReader } from "./config";
import { configSchema, parseKnownLanguages, readConfig } from "./config";

const readerWith = (stored: Record<string, unknown>): ConfigReader => ({
  get: <T = unknown>(path: string): T | undefined =>
    stored[path] as T | undefined,
});

describe("configSchema", () => {
  it("defaults to LRCLIB, translation off, English and no known languages", () => {
    const parsed = configSchema.safeParse({});

    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({
      display: "tab",
      fontSize: 16,
      knownLanguages: [],
      provider: "lrclib",
      targetLang: "en",
      translate: false,
    });
  });

  it("accepts the one provider, a language tag, a size and a boolean", () => {
    const parsed = configSchema.safeParse({
      fontSize: 20,
      knownLanguages: ["en", "es"],
      provider: "lrclib",
      targetLang: "pt-BR",
      translate: true,
    });

    expect(parsed.data).toEqual({
      display: "tab",
      fontSize: 20,
      knownLanguages: ["en", "es"],
      provider: "lrclib",
      targetLang: "pt-BR",
      translate: true,
    });
  });

  it("turns the settings field's comma-separated string into the stored array", () => {
    const parsed = configSchema.safeParse({ knownLanguages: "en, es, DE" });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.knownLanguages).toEqual(["en", "es", "de"]);
  });

  it("rejects known languages that are not lowercase two-letter codes", () => {
    for (const knownLanguages of [["EN"], ["es-AR"], ["english"], [1]]) {
      expect(configSchema.safeParse({ knownLanguages }).success).toBe(false);
    }
  });

  it("rejects more than eight known languages", () => {
    const nine = ["en", "es", "de", "fr", "it", "pt", "nl", "sv", "pl"];

    expect(configSchema.safeParse({ knownLanguages: nine }).success).toBe(
      false
    );
    expect(
      configSchema.safeParse({ knownLanguages: nine.slice(0, 8) }).success
    ).toBe(true);
  });

  it("rejects a provider id there is no implementation for", () => {
    for (const provider of ["lyricsgenius", "LRCLIB", "", null, 1]) {
      expect(configSchema.safeParse({ provider }).success).toBe(false);
    }
  });

  it("rejects a target language the request could not use", () => {
    for (const targetLang of ["auto", "english", "en_US", "", 42]) {
      expect(configSchema.safeParse({ targetLang }).success).toBe(false);
    }
  });

  it("rejects a translate flag that is not a boolean", () => {
    expect(configSchema.safeParse({ translate: "yes" }).success).toBe(false);
  });

  it("shows the lyrics in YouTube's lyrics tab unless another surface is asked for", () => {
    expect(configSchema.safeParse({}).data?.display).toBe("tab");
    for (const display of ["page", "window"]) {
      expect(configSchema.safeParse({ display }).data?.display).toBe(display);
    }
    for (const display of ["panel", "", null, 1]) {
      expect(configSchema.safeParse({ display }).success).toBe(false);
    }
  });

  it("accepts a lyric font size inside 10..28 whole pixels only", () => {
    for (const fontSize of [10, 14, 28]) {
      expect(configSchema.safeParse({ fontSize }).success).toBe(true);
    }
    for (const fontSize of [9, 29, 14.5, "14", null, Number.NaN]) {
      expect(configSchema.safeParse({ fontSize }).success).toBe(false);
    }
  });
});

describe("parseKnownLanguages", () => {
  it("splits, lowercases and trims the codes of one settings string", () => {
    expect(parseKnownLanguages("en, es, DE")).toEqual(["en", "es", "de"]);
  });

  it("keeps only two-letter codes, dropping everything else", () => {
    expect(parseKnownLanguages("en, , english, en_US, x, es")).toEqual([
      "en",
      "es",
    ]);
  });

  it("normalises an array the same way and drops duplicates", () => {
    expect(parseKnownLanguages([" ES ", "es", 42, null, "de"])).toEqual([
      "es",
      "de",
    ]);
  });

  it("caps the list at eight codes", () => {
    expect(parseKnownLanguages("en,es,de,fr,it,pt,nl,sv,pl,da")).toHaveLength(
      8
    );
  });

  it("reads anything unreadable as no known languages", () => {
    for (const value of [undefined, null, 42, {}, true]) {
      expect(parseKnownLanguages(value)).toEqual([]);
    }
  });
});

describe("readConfig", () => {
  it("applies the defaults when nothing was ever stored", () => {
    expect(readConfig(readerWith({}))).toEqual({
      display: "tab",
      fontSize: 16,
      knownLanguages: [],
      provider: "lrclib",
      targetLang: "en",
      translate: false,
    });
  });

  it("reads what was stored", () => {
    expect(
      readConfig(
        readerWith({
          fontSize: 18,
          knownLanguages: ["es"],
          provider: "lrclib",
          targetLang: "de",
          translate: true,
        })
      )
    ).toEqual({
      display: "tab",
      fontSize: 18,
      knownLanguages: ["es"],
      provider: "lrclib",
      targetLang: "de",
      translate: true,
    });
  });

  it("accepts the settings string form of the known languages", () => {
    expect(readConfig(readerWith({ knownLanguages: "en, es" }))).toEqual({
      display: "tab",
      fontSize: 16,
      knownLanguages: ["en", "es"],
      provider: "lrclib",
      targetLang: "en",
      translate: false,
    });
  });

  it("falls back to the defaults for values the schema would reject", () => {
    expect(
      readConfig(
        readerWith({
          fontSize: 99,
          knownLanguages: "english, en_US",
          provider: "lyricsgenius",
          targetLang: "not a language",
          translate: true,
        })
      )
    ).toEqual({
      display: "tab",
      fontSize: 16,
      knownLanguages: [],
      provider: "lrclib",
      targetLang: "en",
      translate: true,
    });
  });

  it("treats a known-language list that is not a list as empty", () => {
    for (const stored of [42, {}, true]) {
      expect(
        readConfig(readerWith({ knownLanguages: stored })).knownLanguages
      ).toEqual([]);
    }
  });

  it("falls back to the default lyric size for a value the panel cannot render", () => {
    for (const stored of [9, 29, 14.5, "20", null, {}]) {
      expect(readConfig(readerWith({ fontSize: stored })).fontSize).toBe(16);
    }
  });

  it("falls back to the lyrics tab for a surface that does not exist", () => {
    for (const display of ["page", "window"]) {
      expect(readConfig(readerWith({ display })).display).toBe(display);
    }
    for (const stored of ["panel", 42, null, {}]) {
      expect(readConfig(readerWith({ display: stored })).display).toBe("tab");
    }
  });

  it("treats anything but true as translation off", () => {
    for (const stored of ["true", 1, null, {}]) {
      expect(readConfig(readerWith({ translate: stored })).translate).toBe(
        false
      );
    }
  });
});
