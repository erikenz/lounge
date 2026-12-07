import { Script } from "node:vm";

import { describe, expect, it } from "vitest";

import type { SyncedLyricsConfig } from "./config";
import { renderPanelScript, renderSyncedLyricsPanelHtml } from "./panel";
import type { PanelSnapshot } from "./panel-runtime";
import { runPanelScript } from "./test-support/panel-harness";

const translating: SyncedLyricsConfig = {
  knownLanguages: [],
  provider: "lrclib",
  targetLang: "pt-BR",
  translate: true,
};

const untranslated: SyncedLyricsConfig = {
  knownLanguages: [],
  provider: "lrclib",
  targetLang: "en",
  translate: false,
};

/** Translation into English for a lyric set whose source is English. */
const knowsEnglish: SyncedLyricsConfig = {
  knownLanguages: ["en"],
  provider: "lrclib",
  targetLang: "pt-BR",
  translate: true,
};

/** A `dt=t` answer for the three lines of {@link timedSnapshot}. */
const THREE_LINE_RESPONSE: unknown = [
  [
    ["uno\n", "one\n", null, null, 10],
    ["dos\n", "two\n", null, null, 10],
    ["tres", "three", null, null, 10],
  ],
  null,
  "en",
];

/** The same answer without the detected-source slot (`[2]` missing). */
const NO_DETECTED_RESPONSE: unknown = [
  [
    ["uno\n", "one\n", null, null, 10],
    ["dos\n", "two\n", null, null, 10],
    ["tres", "three", null, null, 10],
  ],
  null,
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

describe("renderSyncedLyricsPanelHtml", () => {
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
      knownLanguages: [],
      provider: "lrclib",
      targetLang: "en",
      translate: false,
    });

    expect(html).toContain('"translate":false');
    expect(html).toContain('"targetLang":"en"');
  });
});

describe("renderPanelScript", () => {
  it("is JavaScript a document can parse", () => {
    // Parsed, never run: this is the check that the serialised functions are
    // still valid code after the bundler's transform.
    expect(() => new Script(renderPanelScript(translating))).not.toThrow();
  });

  it("carries the panel installer and every pure helper it is handed", () => {
    const script = renderPanelScript(translating);

    for (const name of [
      "collectDetectedLanguage",
      "computeActiveLineIndex",
      "collectTranslatedText",
      "splitTranslatedLines",
      "translateUrl",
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

  it("only talks to the one translate host", () => {
    const script = renderPanelScript(translating);

    expect(script).toContain("https://translate.googleapis.com");
    expect(script.match(/https:\/\//gu)).toEqual(["https://", "https://"]);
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

    expect(panel.rows().map((row) => row.textContent)).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(
      panel.rows().filter((row) => row.classList.contains("active"))
    ).toHaveLength(1);
    expect(panel.rows()[1]?.classList.contains("active")).toBe(true);
    expect(panel.rows()[1]?.scrollCount).toBe(1);
    expect(panel.texts()).toEqual({ subtitle: "Artist", title: "Song" });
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

    expect(panel.rows().map((row) => row.textContent)).toEqual([
      "first",
      "",
      "third",
    ]);
    expect(
      panel.rows().filter((row) => row.classList.contains("active"))
    ).toHaveLength(0);
  });

  it("makes no network request while translation is off", async () => {
    const panel = runPanelScript(renderPanelScript(untranslated));

    await panel.push(timedSnapshot(1));

    expect(panel.fetchCalls).toEqual([]);
  });

  it("sends one batched request and shows the translated lines", async () => {
    const panel = runPanelScript(renderPanelScript(translating), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));

    expect(panel.fetchCalls).toHaveLength(1);
    const url = new URL(panel.fetchCalls[0] ?? "");
    expect(url.origin).toBe("https://translate.googleapis.com");
    expect(url.searchParams.get("tl")).toBe("pt-BR");
    expect(url.searchParams.get("q")).toBe("one\ntwo\nthree");
    expect(panel.rows().map((row) => row.textContent)).toEqual([
      "uno",
      "dos",
      "tres",
    ]);
    expect(panel.status()).toBe("");
  });

  it("reuses the cached translation for the same lyric set", async () => {
    const panel = runPanelScript(renderPanelScript(translating), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));
    await panel.push(timedSnapshot(7));

    expect(panel.fetchCalls).toHaveLength(1);
    expect(panel.rows()[2]?.textContent).toBe("tres");
  });

  it("keeps the original text when the source is a language the listener knows", async () => {
    const panel = runPanelScript(renderPanelScript(knowsEnglish), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));

    expect(panel.fetchCalls).toHaveLength(1);
    expect(panel.rows().map((row) => row.textContent)).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(panel.status()).toBe("Already in en");
  });

  it("reuses the remembered answer instead of refetching a known source", async () => {
    const panel = runPanelScript(renderPanelScript(knowsEnglish), {
      fetch: () => Promise.resolve(THREE_LINE_RESPONSE),
    });

    await panel.push(timedSnapshot(1));
    await panel.push(timedSnapshot(7));

    expect(panel.fetchCalls).toHaveLength(1);
    expect(panel.rows().map((row) => row.textContent)).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(panel.status()).toBe("Already in en");
  });

  it("shows the translation when the answer names no source language", async () => {
    const panel = runPanelScript(renderPanelScript(knowsEnglish), {
      fetch: () => Promise.resolve(NO_DETECTED_RESPONSE),
    });

    await panel.push(timedSnapshot(1));

    expect(panel.rows().map((row) => row.textContent)).toEqual([
      "uno",
      "dos",
      "tres",
    ]);
    expect(panel.status()).toBe("");
  });

  it("keeps the original text when the translation does not line up", async () => {
    const panel = runPanelScript(renderPanelScript(translating), {
      fetch: () =>
        Promise.resolve([[["uno\n", "one\n", null, null, 10]], null, "en"]),
    });

    await panel.push(timedSnapshot(1));

    expect(panel.rows().map((row) => row.textContent)).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(panel.status()).toContain("did not line up");
  });
});
