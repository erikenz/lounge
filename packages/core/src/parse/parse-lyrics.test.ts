import { describe, expect, it } from "vitest";

import editorialFixture from "../../fixtures/browse-lyrics-editorial.json";
import noneFixture from "../../fixtures/browse-lyrics-none.json";
import staticFixture from "../../fixtures/browse-lyrics-static.json";
import timedFlatFixture from "../../fixtures/browse-lyrics-timed-flat.json";
import timedFixture from "../../fixtures/browse-lyrics-timed.json";
import { parseBrowseLyrics } from "./parse-lyrics";

describe("parseBrowseLyrics", () => {
  it("extracts timed lyrics from lyricsData", () => {
    const parsed = parseBrowseLyrics(timedFixture);

    expect(parsed.kind).toBe("timed");
    if (parsed.kind !== "timed") {
      return;
    }
    expect(parsed.lines).toEqual([
      { text: "We're no strangers to love", startTimeMs: 0 },
      { text: "You know the rules and so do I", startTimeMs: 4200 },
      {
        text: "A full commitment's what I'm thinking of",
        startTimeMs: 9000,
      },
    ]);
  });

  it("sorts timed lines arriving out of order and coerces string timestamps", () => {
    const parsed = parseBrowseLyrics(timedFlatFixture);

    expect(parsed.kind).toBe("timed");
    if (parsed.kind !== "timed") {
      return;
    }
    expect(parsed.lines.map((line) => line.startTimeMs)).toEqual([
      1000, 8000, 12_000,
    ]);
  });

  it("falls back to static lyrics from a description shelf", () => {
    const parsed = parseBrowseLyrics(staticFixture);

    expect(parsed).toEqual({
      kind: "static",
      lyrics: {
        kind: "static",
        text: "Static line one\nStatic line two",
      },
    });
  });

  it("returns none for an editorial description shelf without a footer", () => {
    // Real traffic: "About the artist" blurbs are description shelves too.
    expect(parseBrowseLyrics(editorialFixture)).toEqual({ kind: "none" });
  });

  it("prefers the shelf that carries a footer when several are present", () => {
    const parsed = parseBrowseLyrics({
      contents: [editorialFixture.contents, staticFixture.contents],
    });

    expect(parsed).toEqual({
      kind: "static",
      lyrics: {
        kind: "static",
        text: "Static line one\nStatic line two",
      },
    });
  });

  it("ignores a footer-only shelf: text comes from the description", () => {
    expect(
      parseBrowseLyrics({
        contents: {
          musicDescriptionShelfRenderer: {
            footer: { runs: [{ text: "Source: Musixmatch" }] },
          },
        },
      })
    ).toEqual({ kind: "none" });
  });

  it("returns none when neither shape is present", () => {
    expect(parseBrowseLyrics(noneFixture)).toEqual({ kind: "none" });
    expect(parseBrowseLyrics(null)).toEqual({ kind: "none" });
    expect(parseBrowseLyrics({ lyricsData: "changed shape" })).toEqual({
      kind: "none",
    });
  });

  it("ignores lyric lines without text or timestamp", () => {
    expect(
      parseBrowseLyrics({
        lyricsData: {
          lyricLine: [{ text: "no timestamp" }, { startTimeMs: 10 }, "junk"],
        },
      })
    ).toEqual({ kind: "none" });
  });
});
