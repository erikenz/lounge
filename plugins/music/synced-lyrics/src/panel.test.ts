import { Script } from "node:vm";

import { describe, expect, it } from "vitest";

import type { SyncedLyricsConfig } from "./config";
import { renderPanelScript, renderSyncedLyricsPanelHtml } from "./panel";
import type { PanelSnapshot } from "./panel-runtime";
import { runPanelScript } from "./test-support/panel-harness";

const translating: SyncedLyricsConfig = {
  deeplApiKey: "",
  display: "page",
  fontSize: 14,
  knownLanguages: [],
  libreTranslateApiKey: "",
  libreTranslateUrl: "",
  provider: "auto",
  fallback: true,
  targetLang: "pt-BR",
  translate: true,
  translateMixedLanguage: true,
  translationProvider: "google",
};

const untranslated: SyncedLyricsConfig = {
  deeplApiKey: "",
  display: "page",
  fontSize: 14,
  knownLanguages: [],
  libreTranslateApiKey: "",
  libreTranslateUrl: "",
  provider: "auto",
  fallback: false,
  targetLang: "en",
  translate: false,
  translateMixedLanguage: true,
  translationProvider: "google",
};

/** Translation into English for a lyric set whose source is English. */
const knowsEnglish: SyncedLyricsConfig = {
  deeplApiKey: "",
  display: "page",
  fontSize: 14,
  knownLanguages: ["en"],
  libreTranslateApiKey: "",
  libreTranslateUrl: "",
  provider: "auto",
  fallback: true,
  targetLang: "pt-BR",
  translate: true,
  translateMixedLanguage: true,
  translationProvider: "google",
};

const mixedLines: SyncedLyricsConfig = {
  deeplApiKey: "",
  display: "page",
  fontSize: 14,
  knownLanguages: ["en"],
  libreTranslateApiKey: "",
  libreTranslateUrl: "",
  provider: "auto",
  fallback: true,
  targetLang: "en",
  translate: true,
  translateMixedLanguage: true,
  translationProvider: "google",
};

/** A `translate_a/t` answer for the three lines of {@link timedSnapshot}. */
const THREE_LINE_RESPONSE: unknown = [
  ["uno", "en"],
  ["dos", "en"],
  ["tres", "en"],
];

/** The same answer with no detected source language on any line. */
const NO_DETECTED_RESPONSE: unknown = [
  ["uno", null],
  ["dos", null],
  ["tres", null],
];

const timedSnapshot = (currentTime: number): PanelSnapshot => ({
  lyrics: {
    kind: "timed",
    lines: [
      { startTimeMs: 0, text: "one" },
      { startTimeMs: 5000, text: "two" },
      { startTimeMs: 12_500, text: "three" },
    ],
  },
  playback: { currentTime },
  track: { author: "Artist", title: "Song" },
});

describe(renderSyncedLyricsPanelHtml, () => {
  it("renders the document the runtime binds to", () => {
    const html = renderSyncedLyricsPanelHtml(translating);

    expect(html.startsWith("<!doctype html>")).toBe(true);

    for (const marker of [
      'id="lines"',
      'id="status"',
      'id="title"',
      'id="subtitle"',
      '<meta charset="utf-8">',
    ]) {
      expect(html).toContain(marker);
    }
  });

  it("keeps the window title constant so the compositor's float rule matches", () => {
    // The window title is the document title, and the compositor floats the
    // panel by exact title: a track name in here would stop it floating.
    for (const config of [translating, knowsEnglish, untranslated]) {
      const html = renderSyncedLyricsPanelHtml(config);

      expect(html).toContain("<title>Synced lyrics</title>");
      expect(html).not.toContain("Song");
    }
  });

  it("bakes the translation config into the document", () => {
    const html = renderSyncedLyricsPanelHtml(translating);

    expect(html).toContain('"translate":true');
    expect(html).toContain('"targetLang":"pt-BR"');
    expect(html).toContain('"knownLanguages":[]');
  });

  it("bakes the known languages into the document", () => {
    expect(renderSyncedLyricsPanelHtml(knowsEnglish)).toContain(
      '"knownLanguages":["en"]'
    );
  });

  it("bakes translation off and English by default", () => {
    const html = renderSyncedLyricsPanelHtml({
      deeplApiKey: "",
      display: "page",
      fontSize: 14,
      fallback: false,
      knownLanguages: [],
      libreTranslateApiKey: "",
      libreTranslateUrl: "",
      provider: "auto",
      targetLang: "en",
      translate: false,
      translateMixedLanguage: true,
      translationProvider: "google",
    });

    expect(html).toContain('"translate":false');
    expect(html).toContain('"targetLang":"en"');
  });

  it("emits the lyric font size and the style of the secondary line", () => {
    const html = renderSyncedLyricsPanelHtml({ ...translating, fontSize: 20 });

    // The size rides in the baked config; the runtime turns it into the variable
    // the stylesheet sizes every row from, so nothing here is a fixed pixel.
    expect(html).toContain('"fontSize":20');
    expect(html).toContain("var(--lyrics-font-size,16px)");
    expect(html).toContain(
      ".line .translation{display:block;font-size:.85em;opacity:.75"
    );
  });
});

describe(renderPanelScript, () => {
  it("is JavaScript a document can parse", () => {
    // Parsed, never run: this is the check that the serialised functions are
    // still valid code after the bundler's transform.
    expect(() => new Script(renderPanelScript(translating))).not.toThrow();
  });

  it("carries the panel installer and every pure helper it is handed", () => {
    const script = renderPanelScript(translating);

    for (const name of [
      "buildTranslationRequests",
      "computeActiveLineIndex",
      "fillLyricRow",
      "isKnownLanguage",
      "parseTranslation",
      "translationCacheKey",
      "state-snapshot",
    ]) {
      expect(script).toContain(name);
    }
  });

  it("is self-contained: no module system in the overlay document", () => {
    const script = renderPanelScript(translating);

    expect(script).not.toMatch(/\b(?:import|export|require)\b/u);
  });

  it("builds every translate endpoint from config", () => {
    const script = renderPanelScript(translating);

    expect(script).toContain("https://translate.googleapis.com");
    expect(script).toContain("api-free.deepl.com");
    expect(script).toContain("api.deepl.com");
    expect(script.match(/https:\/\//gu)).toStrictEqual([
      "https://",
      "https://",
    ]);
  });

  it("escapes config values that could close the inline script", () => {
    const script = renderPanelScript({
      ...translating,
      targetLang: "</script><script>alert(1)</script>",
    });

    expect(script).not.toContain("<script>alert");
    expect(script).not.toContain("</script>");
    expect(() => new Script(script)).not.toThrow();
  });
});

describe("panel runtime", () => {
  it("says so when the track has no lyrics", async () => {
    const panel = runPanelScript(renderPanelScript(untranslated));

    await panel.push({
      lyrics: null,
      playback: { currentTime: 0 },
      track: null,
    });

    expect(panel.status()).toBe("No lyrics");
    expect(panel.rows()).toHaveLength(0);
    expect(panel.texts().title).toBe("Lounge lyrics");
  });

  it("renders timed lines and highlights the active one", async () => {
    const panel = runPanelScript(renderPanelScript(untranslated));

    await panel.push(timedSnapshot(6));

    expect(panel.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    // No translation on screen means the source line stands alone: no secondary
    // block, the same single-text row the panel has always rendered.
    expect(panel.translationTexts()).toStrictEqual([null, null, null]);
    expect(
      panel.rows().filter((row) => row.classList.contains("active"))
    ).toHaveLength(1);
    expect(panel.rows()[1]?.classList.contains("active")).toBe(true);
    expect(panel.rows()[1]?.scrollCount).toBe(1);
    expect(panel.texts()).toStrictEqual({ subtitle: "Artist", title: "Song" });
  });

  it("moves the highlight only when the active line changes", async () => {
    const panel = runPanelScript(renderPanelScript(untranslated));

    await panel.push(timedSnapshot(6));
    await panel.push(timedSnapshot(7.4));

    expect(panel.rows()[1]?.scrollCount).toBe(1);
    expect(panel.rows()[1]?.classList.contains("active")).toBe(true);

    await panel.push(timedSnapshot(13));

    expect(panel.rows()[1]?.classList.contains("active")).toBe(false);
    expect(panel.rows()[2]?.classList.contains("active")).toBe(true);
    expect(panel.rows()[2]?.scrollCount).toBe(1);
  });

  it("highlights nothing before the first line", async () => {
    const panel = runPanelScript(renderPanelScript(untranslated));

    await panel.push({
      lyrics: { kind: "timed", lines: [{ startTimeMs: 5000, text: "late" }] },
      playback: { currentTime: 1 },
      track: null,
    });

    expect(panel.rows()[0]?.classList.contains("active")).toBe(false);
  });

  it("renders static lyrics as a scrollable block with nothing highlighted", async () => {
    const panel = runPanelScript(renderPanelScript(untranslated));

    await panel.push({
      lyrics: { kind: "static", text: "first\n\nthird" },
      playback: { currentTime: 42 },
      track: null,
    });

    expect(panel.lyricsTexts()).toStrictEqual(["first", "", "third"]);
    expect(
      panel.rows().filter((row) => row.classList.contains("active"))
    ).toHaveLength(0);
  });

  it("makes no network request while translation is off", async () => {
    const panel = runPanelScript(renderPanelScript(untranslated));

    await panel.push(timedSnapshot(1));

    expect(panel.fetchCalls).toStrictEqual([]);
  });

  it("sends one per-line request and shows the translated lines", async () => {
    const panel = runPanelScript(renderPanelScript(translating), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));

    expect(panel.fetchCalls).toHaveLength(1);

    const url = new URL(panel.fetchCalls[0] ?? "");

    expect(url.origin).toBe("https://translate.googleapis.com");
    expect(url.pathname).toBe("/translate_a/t");
    expect(url.searchParams.get("tl")).toBe("pt-BR");
    expect(panel.fetchRequests[0]?.method).toBe("POST");
    expect(
      new URLSearchParams(panel.fetchRequests[0]?.body ?? "").getAll("q")
    ).toStrictEqual(["one", "two", "three"]);
    // Both texts in one row: the original is primary, the translation beneath.
    expect(panel.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    expect(panel.translationTexts()).toStrictEqual(["uno", "dos", "tres"]);
    expect(panel.status()).toBe("");
  });

  it("reuses the cached translation for the same lyric set", async () => {
    const panel = runPanelScript(renderPanelScript(translating), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));
    await panel.push(timedSnapshot(7));

    expect(panel.fetchCalls).toHaveLength(1);
    expect(panel.lyricsTexts()[2]).toBe("three");
  });

  it("keeps the original text when the source is a language the listener knows", async () => {
    const panel = runPanelScript(renderPanelScript(knowsEnglish), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));

    expect(panel.fetchCalls).toHaveLength(1);
    expect(panel.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    // No translation on screen means the source line stands alone: no secondary
    // block, the same single-text row the panel has always rendered.
    expect(panel.translationTexts()).toStrictEqual([null, null, null]);
    expect(panel.status()).toBe("");
  });

  it("reuses the remembered answer instead of refetching a known source", async () => {
    const panel = runPanelScript(renderPanelScript(knowsEnglish), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));
    await panel.push(timedSnapshot(7));

    expect(panel.fetchCalls).toHaveLength(1);
    expect(panel.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    // No translation on screen means the source line stands alone: no secondary
    // block, the same single-text row the panel has always rendered.
    expect(panel.translationTexts()).toStrictEqual([null, null, null]);
    expect(panel.status()).toBe("");
  });

  it("shows the translation when the answer names no source language", async () => {
    const panel = runPanelScript(renderPanelScript(knowsEnglish), {
      fetch: () => Promise.resolve(NO_DETECTED_RESPONSE),
    });

    await panel.push(timedSnapshot(1));

    // Both texts in one row: the original is primary, the translation beneath.
    expect(panel.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    expect(panel.translationTexts()).toStrictEqual(["uno", "dos", "tres"]);
    expect(panel.status()).toBe("");
  });

  it("keeps the original text when the translation does not line up", async () => {
    const panel = runPanelScript(renderPanelScript(translating), {
      fetch: () => Promise.resolve([["uno", "en"]]),
    });

    await panel.push(timedSnapshot(1));

    expect(panel.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    // No translation on screen means the source line stands alone: no secondary
    // block, the same single-text row the panel has always rendered.
    expect(panel.translationTexts()).toStrictEqual([null, null, null]);
    expect(panel.status()).toContain("did not line up");
  });

  it("keeps both texts inside the row the highlight follows", async () => {
    const panel = runPanelScript(renderPanelScript(translating), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(6));

    // The highlight belongs to the row, so it covers the translation and the
    // source line under it without either text leaving the active state.
    const active = panel
      .rows()
      .filter((row) => row.classList.contains("active"));

    expect(active).toHaveLength(1);
    expect(active[0]?.children.map((child) => child.className)).toStrictEqual([
      "lyrics",
      "translation",
    ]);
    expect(panel.lyricsTexts()[1]).toBe("two");
    expect(panel.translationTexts()[1]).toBe("dos");
    // Still the row that is scrolled to: it is the box that holds both texts.
    expect(panel.rows()[1]?.scrollCount).toBe(1);
  });

  it("translates only the non-known lines of a mixed-language song", async () => {
    const panel = runPanelScript(renderPanelScript(mixedLines), {
      fetch: () =>
        Promise.resolve([
          ["one", "en"],
          ["Hello", "ja"],
          ["three", "en"],
        ]),
    });

    await panel.push({
      lyrics: {
        kind: "timed",
        lines: [
          { startTimeMs: 0, text: "one" },
          { startTimeMs: 5000, text: "こんにちは" },
          { startTimeMs: 12_500, text: "three" },
        ],
      },
      playback: { currentTime: 1 },
      track: { author: "Artist", title: "Song" },
    });

    expect(panel.lyricsTexts()).toStrictEqual(["one", "こんにちは", "three"]);
    expect(panel.translationTexts()).toStrictEqual([null, "Hello", null]);
    expect(panel.status()).toBe("");
  });

  it("applies the configured font size to the lyric list", () => {
    for (const fontSize of [10, 20, 28]) {
      const panel = runPanelScript(
        renderPanelScript({ ...untranslated, fontSize })
      );

      expect(panel.listStyle("--lyrics-font-size")).toBe(`${fontSize}px`);
    }
  });
});
