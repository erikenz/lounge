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
  knownLanguages: [],
  targetLang: "pt-BR",
  translate: true,
};

const answer = (body: unknown, status = 200): LyricsResponse => ({
  json: () => Promise.resolve(body),
  ok: status >= 200 && status < 300,
  status,
});

/** A `dt=t` answer for {@link rows}, detected as English. */
const THREE_LINES: unknown = [
  [
    ["uno\n", "one\n", null, null, 10],
    ["dos\n", "two\n", null, null, 10],
    ["tres", "three", null, null, 10],
  ],
  null,
  "en",
];

/** A request that never reaches a server. */
const deadFetch: LyricsFetch = () =>
  Promise.reject(new Error("socket hang up"));

const callsTo = (
  body: unknown,
  status = 200
): { readonly fetch: LyricsFetch; readonly urls: string[] } => {
  const urls: string[] = [];
  return {
    fetch: (url) => {
      urls.push(url);
      return Promise.resolve(answer(body, status));
    },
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

  it("asks one batched request and puts the translation under each line", async () => {
    const { fetch, urls } = callsTo(THREE_LINES);

    const result = await translateRows(rows, translating, { fetch });

    expect(urls).toHaveLength(1);

    const url = new URL(urls[0] ?? "");

    expect(url.origin).toBe("https://translate.googleapis.com");
    expect(url.searchParams.get("tl")).toBe("pt-BR");
    expect(url.searchParams.get("q")).toBe("one\ntwo\nthree");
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
    expect(result.status).toBe("Already in en");
  });

  it("treats the target language itself as known", async () => {
    const { fetch } = callsTo(THREE_LINES);

    const result = await translateRows(
      rows,
      { ...translating, knownLanguages: ["en"], targetLang: "en" },
      { fetch }
    );

    expect(result.status).toBe("Already in en");
  });

  it("leaves interlude markers untranslated", async () => {
    // A record marks an instrumental break with a bare note ("♪"); the
    // service "translates" it right back, and rendering that as the row's
    // translation drew a second, dimmer note under the first (seen live).
    const { fetch } = callsTo([
      [
        ["uno\n", "one\n", null, null, 10],
        ["\u266A\n", "\u266A\n", null, null, 10],
        ["tres", "three", null, null, 10],
      ],
      null,
      "en",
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
    const { fetch } = callsTo([
      [["uno\n", "one\n", null, null, 10]],
      null,
      "en",
    ]);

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
    expect(known.status).toBe("Already in en");
  });

  it("bounds the cache", async () => {
    const pairs: [string, TranslationAnswer][] = Array.from(
      { length: MAX_TRANSLATIONS + 5 },
      (_, index) => [`key-${index}`, { detected: null, lines: [] }]
    );
    const cache = new Map<string, TranslationAnswer>(pairs);
    const { fetch } = callsTo(THREE_LINES);

    // One more answer than the cap allows: the oldest entry is evicted.
    await translateRows(rows, translating, { cache, fetch });

    expect(cache.size).toBe(MAX_TRANSLATIONS);
    expect(cache.has("key-0")).toBe(false);
  });
});
