/**
 * Page-mode tests: what the main process ships, and when.
 *
 * The layer itself is covered by `./layer-runtime.test`; this file covers the
 * half that owns the data — the serialised programs, the payload it builds from
 * the store, the main-world translation, the throttle, and teardown. The page
 * seam is a fake that records the exact strings `ctx.inject.page` would run.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { Script } from "node:vm";

import type { PluginContext } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import type { StoredConfig } from "./config";
import {
  createPageLyrics,
  renderLyricsPageScript,
  renderLyricsPageTeardownScript,
  signatureOf,
} from "./page";
import type { LyricsFetch, LyricsResponse } from "./provider";
import type { LyricsPayload } from "./row-view";

interface TestLine {
  readonly startTimeMs: number;
  readonly text: string;
}

type TestLyrics =
  | { readonly kind: "timed"; readonly lines: readonly TestLine[] }
  | { readonly kind: "static"; readonly text: string }
  | null;

interface TestState {
  /** The playback slice, carried so a tick can be simulated whole. */
  readonly playback: { readonly currentTime: number };
  readonly lyrics: TestLyrics;
  readonly track: {
    readonly author: string;
    readonly title: string;
  } | null;
}

const payload: LyricsPayload = {
  emptyHint: "",
  fontSize: 14,
  lyrics: {
    kind: "timed",
    rows: [{ startTimeMs: 0, text: "one", translation: null }],
  },
  mode: "page",
  provider: "auto",
  source: "lrclib",
  status: "",
  track: { author: "Artist", title: "Song" },
};

const answer = (body: unknown, status = 200): LyricsResponse => ({
  json: () => Promise.resolve(body),
  ok: status >= 200 && status < 300,
  status,
});

/** A `translate_a/t` answer for the three-line set below. */
const TRANSLATED: unknown = [
  ["uno", "en"],
  ["dos", "en"],
  ["tres", "en"],
];

const timedLyrics: TestLyrics = {
  kind: "timed",
  lines: [
    { startTimeMs: 0, text: "one" },
    { startTimeMs: 5000, text: "two" },
    { startTimeMs: 12_500, text: "three" },
  ],
};

interface Harness {
  readonly dispose: () => void;
  readonly injections: readonly string[];
  readonly logs: readonly string[];
  readonly set: (next: Partial<TestState>) => void;
}

const createHarness = (
  options: {
    readonly config?: StoredConfig;
    readonly fetch?: LyricsFetch;
    readonly inject?: boolean;
    readonly initial?: Partial<TestState>;
  } = {}
): Harness => {
  let state: TestState = {
    playback: { currentTime: 0 },
    lyrics: null,
    track: { author: "Artist", title: "Song" },
    ...options.initial,
  };
  const listeners = new Set<(next: TestState) => void>();
  const injections: string[] = [];
  const logs: string[] = [];
  const config = options.config ?? {};

  const ctx = {
    get: (path: string): unknown => config[path],
    stateStore: {
      get: () => state,
      subscribe: (listener: (next: TestState) => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  };

  const create = createPageLyrics({
    fetch: options.fetch,
    log: (message) => {
      logs.push(message);
    },
  });

  const full =
    options.inject === false
      ? ctx
      : {
          ...ctx,
          inject: {
            page: (script: string) => {
              injections.push(script);
              return Promise.resolve();
            },
          },
        };

  // SAFETY: the fake context carries exactly what this module reads — `get`,
  // `stateStore` (get/subscribe) and, unless a test omits it, `inject.page`.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above; the fake carries exactly what this module reads.
  const dispose = create(full as unknown as PluginContext);

  return {
    dispose: () => dispose?.(),
    injections,
    logs,
    set: (next) => {
      state = { ...state, ...next };
      for (const listener of listeners) {
        listener(state);
      }
    },
  };
};

/** Lets a queued translation request settle. */
const settle = async (): Promise<void> => {
  await sleep(0);
};

describe(renderLyricsPageScript, () => {
  it("is one self-contained program a page can parse", () => {
    const script = renderLyricsPageScript(payload);

    expect(() => new Script(script)).not.toThrow();
    expect(script.startsWith("(() => {")).toBe(true);
    expect(script.trimEnd().endsWith("})();")).toBe(true);
    // Nothing is imported, required or exported: the page has no module graph.
    expect(script).not.toMatch(/\b(?:import|export|require)\s/u);
  });

  it("carries the payload and the installer, and no network origin", () => {
    const script = renderLyricsPageScript(payload);

    expect(script).toContain('"text":"one"');
    expect(script).toContain("__loungeLyricsData");
    expect(script).toContain("computeActiveLineIndex");
    expect(script).toContain("fillLyricRow");
    // The whole reason the translation happens in the main process: this
    // program must be invisible to the page's CSP.
    expect(script).not.toContain("http");
  });

  it("removes the layer, the styles and its own globals on teardown", () => {
    const script = renderLyricsPageTeardownScript();

    expect(() => new Script(script)).not.toThrow();

    for (const marker of [
      "__loungeLyricsTeardown",
      "__loungeLyricsState",
      "__loungeLyricsInstalled",
      "__loungeLyricsData",
    ]) {
      expect(script).toContain(marker);
    }
  });
});

describe(createPageLyrics, () => {
  it("does nothing at all while the display is the floating window", () => {
    const harness = createHarness({
      config: { display: "window" },
      initial: { lyrics: timedLyrics },
    });

    expect(harness.injections).toStrictEqual([]);
    expect(harness.logs).toStrictEqual([]);
  });

  it("says so once when the host has no page seam", () => {
    const harness = createHarness({
      initial: { lyrics: timedLyrics },
      inject: false,
    });

    expect(harness.injections).toStrictEqual([]);
    expect(harness.logs).toHaveLength(1);
    expect(harness.logs[0]).toContain("page-injection seam");
  });

  it("injects one program carrying the timed rows and the font size", () => {
    const harness = createHarness({
      config: { fontSize: 20 },
      initial: { lyrics: timedLyrics },
    });

    expect(harness.injections).toHaveLength(1);

    const [script = ""] = harness.injections;

    expect(script).toContain('"text":"two"');
    expect(script).toContain('"startTimeMs":12500');
    expect(script).toContain('"fontSize":20');
    expect(script).toContain('"title":"Song"');
  });

  it("ships the lyrics tab as the default surface", () => {
    const harness = createHarness({ initial: { lyrics: timedLyrics } });

    // The layer decides where to draw from the payload, not from its own default.
    expect(harness.injections[0]).toContain('"mode":"tab"');
  });

  it("ships the fixed box for display=page", () => {
    const harness = createHarness({
      config: { display: "page" },
      initial: { lyrics: timedLyrics },
    });

    expect(harness.injections[0]).toContain('"mode":"page"');
  });

  it("ships a static shelf as its own lines, with no timing", () => {
    const harness = createHarness({
      initial: { lyrics: { kind: "static", text: "first\n\nthird" } },
    });

    const [script = ""] = harness.injections;

    expect(script).toContain('"kind":"static"');
    expect(script).toContain('"text":"third"');
    expect(script).toContain('"startTimeMs":0');
  });

  it("re-ships when the lookup state flips on an unchanged store", () => {
    // A failed lookup used to leave "Looking up lyrics…" frozen: the wording
    // is not a store slice, and the payload identity did not include it, so
    // the throttle swallowed the re-ship. The lookup state is part of the
    // identity now — a flip is a new payload even when the store is identical.
    const state = {
      playback: { currentTime: 10, duration: 200 },
      lyrics: null,
      track: { author: "Artist", title: "Song", videoId: "v1" },
    };
    const config = {
      deeplApiKey: "",
      display: "tab",
      fontSize: 16,
      knownLanguages: [],
      libreTranslateApiKey: "",
      libreTranslateUrl: "",
      provider: "youtube",
      fallback: true,
      targetLang: "en",
      translate: true,
      translateMixedLanguage: true,
      translationProvider: "google",
    } as const;

    expect(signatureOf(state, config, true)).not.toBe(
      signatureOf(state, config, false)
    );
  });

  it('says "No synced lyrics found" when the track has none and nothing is in flight', () => {
    const harness = createHarness({ initial: { lyrics: null } });

    expect(harness.injections[0]).toContain(
      '"status":"No synced lyrics found"'
    );
    expect(harness.injections[0]).toContain('"lyrics":null');
  });

  it("names the provider when the fallback switch leaves it alone", () => {
    // No lyrics and the switch off: only the configured provider was asked,
    // so the status says which one, not "no synced lyrics" across the board.
    const harness = createHarness({
      config: { provider: "lrclib", fallback: false },
      initial: { lyrics: null },
    });

    expect(harness.injections[0]).toContain(
      '"status":"LRCLIB has no synced lyrics for this track"'
    );
  });

  it("explains a plain shelf under the YouTube default with the switch off", () => {
    // The shelf IS the answer the listener picked; the line explains why
    // nothing is highlighted, so the plain rows do not read as broken.
    const harness = createHarness({
      config: { provider: "youtube", fallback: false },
      initial: { lyrics: { kind: "static", text: "YouTube's shelf" } },
    });

    expect(harness.injections[0]).toContain(
      '"status":"YouTube Music has no synced lyrics for this track — showing plain lyrics"'
    );
    expect(harness.injections[0]).toContain('"kind":"static"');
  });

  it("injects nothing when a store change is not a lyric or track change", () => {
    const harness = createHarness({ initial: { lyrics: timedLyrics } });

    // Same track, same lyrics: this is what a playback tick looks like.
    harness.set({ lyrics: timedLyrics });
    harness.set({ track: { author: "Artist", title: "Song" } });

    expect(harness.injections).toHaveLength(1);
  });

  it("injects nothing while only the playback clock moves", () => {
    const harness = createHarness({ initial: { lyrics: timedLyrics } });

    // A real `timeupdate` replaces the whole snapshot and the playback slice
    // with it, but hands back the very same track and lyrics objects. Each tick
    // below is a new playback object with the slices untouched — exactly the
    // shape the reference fast path must swallow without serialising anything.
    for (let second = 1; second <= 5; second += 1) {
      harness.set({ playback: { currentTime: second } });
    }

    expect(harness.injections).toHaveLength(1);
  });

  it("injects again when the track changes", () => {
    const harness = createHarness({ initial: { lyrics: timedLyrics } });

    harness.set({ lyrics: null, track: { author: "Other", title: "Next" } });

    expect(harness.injections).toHaveLength(2);
    expect(harness.injections[1]).toContain('"title":"Next"');
  });

  it("translates in the main process and ships the finished rows", async () => {
    const harness = createHarness({
      config: { targetLang: "pt-BR", translate: true },
      fetch: () => Promise.resolve(answer(TRANSLATED)),
      initial: { lyrics: timedLyrics },
    });

    // The original text goes out first, before the request even resolves.
    expect(harness.injections).toHaveLength(1);

    await settle();

    expect(harness.injections).toHaveLength(2);

    const [translated = ""] = harness.injections.slice(-1);

    expect(translated).toContain('"translation":"uno"');
    expect(translated).toContain('"translation":"tres"');
    // Still no origin in the program the page runs.
    expect(translated).not.toContain("http");
  });

  it("keeps the original text for a language the listener already speaks", async () => {
    const harness = createHarness({
      config: { knownLanguages: ["en"], targetLang: "pt-BR", translate: true },
      fetch: () => Promise.resolve(answer(TRANSLATED)),
      initial: { lyrics: timedLyrics },
    });

    await settle();

    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain('"translation":null');
    expect(last).toContain('"status":""');
    expect(last).not.toContain("Already in");
  });

  it("ships the original text when the request fails", async () => {
    const harness = createHarness({
      config: { translate: true },
      fetch: () => Promise.resolve(answer(null, 500)),
      initial: { lyrics: timedLyrics },
    });

    await settle();

    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain("Translation unavailable (HTTP 500)");
    expect(last).toContain('"translation":null');
  });

  it("drops a translation that arrives after the track changed", async () => {
    const harness = createHarness({
      config: { translate: true },
      fetch: () => Promise.resolve(answer(TRANSLATED)),
      initial: { lyrics: timedLyrics },
    });

    harness.set({ lyrics: null, track: { author: "Other", title: "Next" } });
    await settle();

    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain('"title":"Next"');
    expect(last).not.toContain('"translation":"uno"');
  });

  it("leaves the seam holding a teardown script on disable", () => {
    const harness = createHarness({ initial: { lyrics: timedLyrics } });

    harness.dispose();

    const [last = ""] = harness.injections.slice(-1);

    expect(last).toContain("__loungeLyricsTeardown");
  });

  it("stops shipping once disposed", () => {
    const harness = createHarness({ initial: { lyrics: timedLyrics } });

    harness.dispose();
    const before = harness.injections.length;
    harness.set({ lyrics: null, track: { author: "Other", title: "Next" } });

    expect(harness.injections).toHaveLength(before);
  });
});
