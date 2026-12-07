import { describe, expect, it } from "vitest";

import type { ConfigReader } from "./config";
import { configSchema, readConfig } from "./config";

const readerWith = (stored: Record<string, unknown>): ConfigReader => ({
  get: <T = unknown>(path: string): T | undefined =>
    stored[path] as T | undefined,
});

describe("configSchema", () => {
  it("defaults to LRCLIB, translation off and English", () => {
    const parsed = configSchema.safeParse({});

    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({
      provider: "lrclib",
      targetLang: "en",
      translate: false,
    });
  });

  it("accepts the one provider, a language tag and a boolean", () => {
    const parsed = configSchema.safeParse({
      provider: "lrclib",
      targetLang: "pt-BR",
      translate: true,
    });

    expect(parsed.data).toEqual({
      provider: "lrclib",
      targetLang: "pt-BR",
      translate: true,
    });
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
});

describe("readConfig", () => {
  it("applies the defaults when nothing was ever stored", () => {
    expect(readConfig(readerWith({}))).toEqual({
      provider: "lrclib",
      targetLang: "en",
      translate: false,
    });
  });

  it("reads what was stored", () => {
    expect(
      readConfig(
        readerWith({ provider: "lrclib", targetLang: "de", translate: true })
      )
    ).toEqual({ provider: "lrclib", targetLang: "de", translate: true });
  });

  it("falls back to the defaults for values the schema would reject", () => {
    expect(
      readConfig(
        readerWith({
          provider: "lyricsgenius",
          targetLang: "not a language",
          translate: true,
        })
      )
    ).toEqual({ provider: "lrclib", targetLang: "en", translate: true });
  });

  it("treats anything but true as translation off", () => {
    for (const stored of ["true", 1, null, {}]) {
      expect(readConfig(readerWith({ translate: stored })).translate).toBe(
        false
      );
    }
  });
});
