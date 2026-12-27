/**
 * The panel's runtime: everything that runs INSIDE the overlay document.
 *
 * The overlay is a `data:` URL, so there is no module graph, no bundler and no
 * import in there. This module is the panel's whole program, and `./panel`
 * ships it by serialising it with `Function.prototype.toString` — which is why
 * the two contracts below matter:
 *
 * 1. The body must be self-contained. Anything it needs from the rest of the
 *     plugin arrives through `hooks` (real functions, serialised the same way),
 *     never through a module-scope constant or a closure.
 * 2. It must typecheck against the DOM lib, because that is where it really
 *     runs. `plugins/music/synced-lyrics/tsconfig.json` enables that lib for exactly
 *     this file; no other module in the package touches the DOM.
 *
 * Data flow stays one-way: the app pushes `state-snapshot` (track, playback,
 * lyrics) and the panel renders it. The only thing the panel ever sends is the
 * optional translation request, and only when the user turned it on.
 *
 * A row is two elements when a translation succeeded: the original lyric as the
 * primary text (the line the listener reads), the translation under it as the
 * smaller secondary. When translation is off or skipped (a known source
 * language) the row holds only the original text, so nothing about the
 * untranslated view changed.
 */
import type { SyncedLyricsConfig } from "./config";
import type { TranslationProvider } from "./paths";
import type {
  LineSelectionInput,
  ParsedTranslation,
  TranslationHttpRequest,
  TranslationRequestSettings,
} from "./translate";
/** One lyric line as the wire snapshot carries it. */
export interface PanelLine {
  readonly text: string;
  readonly startTimeMs: number;
}

/** The three shapes the wire snapshot can carry for `lyrics`. */
export type PanelLyrics =
  | { readonly kind: "timed"; readonly lines: readonly PanelLine[] }
  | { readonly kind: "static"; readonly text: string }
  | null;

/**
 * The slice of the `state-snapshot` payload the panel reads.
 *
 * Structural, not imported: a plugin may not depend on the app's IPC types (or
 * on the app at all), and the preload has already validated the payload against
 * the wire schema before it reaches this handler.
 */
export interface PanelSnapshot {
  readonly lyrics: PanelLyrics;
  readonly playback: { readonly currentTime: number };
  readonly track: { readonly author: string; readonly title: string } | null;
}

/** The slice of `window.lounge` the panel uses: subscribe, nothing else. */
export interface PanelBridge {
  readonly subscribe: (
    channel: "state-snapshot",
    onEvent: (payload: PanelSnapshot) => void,
    onError?: (failure: unknown) => void
  ) => () => void;
}

/**
 * The pure functions the panel needs, injected by `./panel`.
 *
 * Serialising them separately keeps each one a tested, exported module function
 * while still ending up as plain code inside the overlay document.
 */
export interface PanelHooks {
  readonly buildTranslationRequests: (
    settings: TranslationRequestSettings,
    lines: readonly string[]
  ) => readonly TranslationHttpRequest[];
  readonly computeActiveLineIndex: (
    startTimesMs: readonly number[],
    currentTimeMs: number
  ) => number;
  /** Shared with the in-page layer, so a row looks the same in both. */
  readonly fillLyricRow: (
    row: HTMLElement,
    original: string,
    translation: string | null
  ) => void;
  /** Shared with the in-page layer: does the listener already read this? */
  readonly isKnownLanguage: (
    detected: string | null,
    knownLanguages: readonly string[],
    targetLang: string
  ) => boolean;
  readonly parseTranslation: (
    provider: TranslationProvider,
    payloads: readonly unknown[],
    lineCount: number
  ) => ParsedTranslation;
  /** Shared per-line gating, serialised from `./translate`. */
  readonly selectTranslationLines: (
    input: LineSelectionInput
  ) => readonly (string | null)[];
  readonly translationCacheKey: (
    provider: string,
    targetLang: string,
    lines: readonly string[]
  ) => string;
}

/** One remembered translate answer: what the source was, and the split lines. */
interface TranslationAnswer {
  readonly detected: string | null;
  readonly lineLanguages: readonly (string | null)[] | null;
  readonly lines: readonly string[];
}

/**
 * Wires the panel document up and subscribes it to the app.
 *
 * Rendering is signature-guarded in both directions: DOM rows are rebuilt only
 * when the lyric set itself changes (a new track, a new delivery), and the
 * highlight moves only when the active line actually changes. A snapshot arrives
 * on every playback tick, so anything else would fight the scroll position and
 * the user's own scrolling several times a second.
 */
export const installPanel = (
  config: SyncedLyricsConfig,
  hooks: PanelHooks
): void => {
  const listElement = document.querySelector<HTMLElement>("#lines");
  const statusElement = document.querySelector<HTMLElement>("#status");
  const titleElement = document.querySelector<HTMLElement>("#title");
  const subtitleElement = document.querySelector<HTMLElement>("#subtitle");

  if (
    listElement === null ||
    statusElement === null ||
    titleElement === null ||
    subtitleElement === null
  ) {
    return;
  }

  // One variable from the config baked into this panel (see `./panel`): the
  // stylesheet sizes `.line` from it, so a row's height follows the text rather
  // than any fixed pixel value here.
  listElement.style.setProperty("--lyrics-font-size", `${config.fontSize}px`);

  let sourceLines: string[] = [];
  let startTimesMs: number[] = [];
  let translatedLines: (string | null)[] = [];
  let rows: HTMLElement[] = [];
  /** Identity of the lyric set on screen; a change means a rebuild. */
  let fingerprint = "";
  let activeIndex = -1;

  // Strings live inside the function, not at module scope: this body is
  // serialised into the overlay document, where module scope does not exist.
  const NO_LYRICS = "No lyrics";
  const WAITING = "Waiting for the player…";
  const EMPTY = "";

  const setStatus = (text: string): void => {
    statusElement.textContent = text;
  };

  /**
   * Translation cache. A `data:` document has an opaque origin, so Chromium
   * refuses `sessionStorage`; that is a refetch per open, not a failure, and it
   * is why every storage access is guarded.
   */
  // oxlint-disable-next-line consistent-function-scoping -- these two must stay inside the serialised function: the panel document has no module scope.
  const readCache = (key: string): string | null => {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  };

  // oxlint-disable-next-line consistent-function-scoping -- see readCache.
  const writeCache = (key: string, value: string): void => {
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      // Refused storage only costs a refetch on the next open.
    }
  };

  /**
   * Paints one row through the shared painter (`./row-view`): the original lyric
   * as the primary text, the translation beneath it when there is one, and the
   * original alone otherwise — the same row the in-page layer renders.
   */
  const paintRow = (index: number): void => {
    const row = rows[index];
    if (row === undefined) {
      return;
    }
    const line = sourceLines[index] ?? EMPTY;
    // An interlude marker ("♪") is not language: whatever the service echoed
    // back for it, the row shows the marker alone. The same rule lives in
    // `./row-view` (`isTranslatable`) for the in-page layer — duplicated here
    // because this runtime is serialised and carries no module system.
    const translation = /[\p{L}\p{N}]/u.test(line)
      ? (translatedLines[index] ?? null)
      : null;
    hooks.fillLyricRow(row, line, translation);
  };

  const repaintRows = (): void => {
    for (const index of rows.keys()) {
      paintRow(index);
    }
  };

  /** Whether the lyrics are already in a language the listener does not need
   *  translated: one they speak, or the translation target itself (an
   *  en→en "translation" would just duplicate every line). */
  const isKnownLanguage = (detected: string | null): boolean =>
    hooks.isKnownLanguage(detected, config.knownLanguages, config.targetLang);

  const applyTranslation = (
    answer: TranslationAnswer,
    forFingerprint: string
  ): void => {
    // The lyric set changed while the request was in flight: the answer belongs
    // to something no longer on screen.
    if (forFingerprint !== fingerprint) {
      return;
    }
    translatedLines = [
      ...hooks.selectTranslationLines({
        detected: answer.detected,
        knownLanguages: config.knownLanguages,
        lineLanguages: answer.lineLanguages,
        lines: answer.lines,
        mixedLanguage: config.translateMixedLanguage,
        sourceLines,
        targetLang: config.targetLang,
      }),
    ];
    repaintRows();
    setStatus(EMPTY);
  };

  /** A cache entry this panel wrote, or `null` when the entry is not one. */
  // oxlint-disable-next-line consistent-function-scoping -- must stay inside the serialised function: the panel document has no module scope.
  const asAnswer = (
    value: unknown,
    expectedLines: number
  ): TranslationAnswer | null => {
    if (typeof value !== "object" || value === null) {
      return null;
    }
    const entry = value as {
      readonly detected?: unknown;
      readonly lineLanguages?: unknown;
      readonly lines?: unknown;
    };
    const { lines } = entry;
    if (
      !Array.isArray(lines) ||
      lines.length !== expectedLines ||
      !lines.every((line) => typeof line === "string")
    ) {
      return null;
    }
    let lineLanguages: (string | null)[] | null = null;
    const rawLineLanguages = entry.lineLanguages;
    if (
      Array.isArray(rawLineLanguages) &&
      rawLineLanguages.length === expectedLines
    ) {
      const parsed: (string | null)[] = [];
      let valid = true;
      for (const language of rawLineLanguages) {
        const lineLanguage: unknown = language;
        if (lineLanguage === null || typeof lineLanguage === "string") {
          parsed.push(lineLanguage);
        } else {
          valid = false;
          break;
        }
      }
      lineLanguages = valid ? parsed : null;
    }
    return {
      detected: typeof entry.detected === "string" ? entry.detected : null,
      lineLanguages,
      lines,
    };
  };

  /**
   * One request per lyric set: every line joined by `\n`, split back afterwards.
   *
   * Batching is not an optimisation here, it is the difference between one
   * request per panel open and one request per line — the latter would also send
   * the same text over and over. The fetch cannot be skipped for a known
   * language either: the source language is only known once the answer is here.
   */
  const requestTranslation = async (forFingerprint: string): Promise<void> => {
    const cacheKey = `synced-lyrics:${hooks.translationCacheKey(
      config.translationProvider,
      config.targetLang,
      sourceLines
    )}`;

    const cached = readCache(cacheKey);
    if (cached !== null) {
      try {
        const answer = asAnswer(JSON.parse(cached), sourceLines.length);
        if (answer !== null) {
          applyTranslation(answer, forFingerprint);
          return;
        }
      } catch {
        // A corrupt entry is refetched rather than shown.
      }
    }

    setStatus("Translating…");
    try {
      const requests = hooks.buildTranslationRequests(
        {
          deeplApiKey: config.deeplApiKey,
          libreTranslateApiKey: config.libreTranslateApiKey,
          libreTranslateUrl: config.libreTranslateUrl,
          provider: config.translationProvider,
          targetLang: config.targetLang,
        },
        sourceLines
      );
      if (requests.length === 0) {
        setStatus("Translation unavailable (check translation settings)");
        return;
      }
      const responses = await Promise.all(
        requests.map((request) => {
          const endpoint = new URL(request.url);
          if (endpoint.protocol !== "https:" && endpoint.protocol !== "http:") {
            throw new Error("unsupported translation endpoint");
          }
          return fetch(endpoint, {
            body: request.body,
            headers: request.headers,
            method: request.method,
          });
        })
      );
      for (const response of responses) {
        if (!response.ok) {
          setStatus(`Translation unavailable (HTTP ${response.status})`);
          return;
        }
      }
      const payloads: unknown[] = await Promise.all(
        responses.map((response) => response.json())
      );
      const parsed = hooks.parseTranslation(
        config.translationProvider,
        payloads,
        sourceLines.length
      );
      const { detected, lineLanguages, lines } = parsed;
      if (lines === null) {
        if (detected !== null && isKnownLanguage(detected)) {
          translatedLines = [];
          repaintRows();
          setStatus(EMPTY);
          return;
        }
        setStatus("Translation did not line up; showing the original text");
        return;
      }
      // The answer is remembered either way: a later open may have a different
      // known-language setting, and the translation is what makes it reusable.
      writeCache(cacheKey, JSON.stringify({ detected, lineLanguages, lines }));
      applyTranslation({ detected, lineLanguages, lines }, forFingerprint);
    } catch {
      setStatus("Translation failed; showing the original text");
    }
  };

  const rebuildRows = (
    lines: readonly string[],
    starts: readonly number[],
    nextFingerprint: string
  ): void => {
    if (nextFingerprint === fingerprint) {
      return;
    }
    fingerprint = nextFingerprint;
    sourceLines = [...lines];
    startTimesMs = [...starts];
    translatedLines = [];
    rows = [];
    activeIndex = -1;
    listElement.replaceChildren();

    for (const text of sourceLines) {
      const row = document.createElement("div");
      row.className = "line";
      row.textContent = text;
      listElement.append(row);
      rows.push(row);
    }
    repaintRows();

    if (sourceLines.length === 0) {
      setStatus(NO_LYRICS);
      return;
    }

    setStatus(EMPTY);
    if (config.translate) {
      void requestTranslation(nextFingerprint);
    }
  };

  const showActive = (index: number): void => {
    if (index === activeIndex) {
      return;
    }
    const previous = rows[activeIndex];
    if (previous !== undefined) {
      previous.classList.remove("active");
    }
    activeIndex = index;
    const next = rows[index];
    if (next === undefined) {
      return;
    }
    next.classList.add("active");
    // The row is the scroll target, not a line inside it: `scrollIntoView`
    // measures the rendered box, so a translated row (primary + secondary) is
    // centred as one and the primary line stays on screen at any font size.
    next.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const render = (snapshot: PanelSnapshot): void => {
    titleElement.textContent =
      snapshot.track === null || snapshot.track.title === EMPTY
        ? "Lounge lyrics"
        : snapshot.track.title;
    subtitleElement.textContent =
      snapshot.track === null ? EMPTY : snapshot.track.author;

    const { lyrics } = snapshot;
    if (lyrics === null) {
      rebuildRows([], [], EMPTY);
      showActive(-1);
      setStatus(NO_LYRICS);
      return;
    }

    if (lyrics.kind === "static") {
      // Static lyrics have no timeline: the whole text is one scrollable block
      // and nothing is ever highlighted.
      rebuildRows(lyrics.text.split("\n"), [], `static:${lyrics.text}`);
      showActive(-1);
      return;
    }

    const starts = lyrics.lines.map((line) => line.startTimeMs);
    rebuildRows(
      lyrics.lines.map((line) => line.text),
      starts,
      // JSON keeps the identity unambiguous and printable: a control-character
      // separator would have to survive serialisation into the overlay source.
      `timed:${JSON.stringify([starts, lyrics.lines.map((line) => line.text)])}`
    );
    showActive(
      hooks.computeActiveLineIndex(
        startTimesMs,
        Math.round(snapshot.playback.currentTime * 1000)
      )
    );
  };

  // SAFETY: the preload injects `window.lounge` (the channel-whitelisted bridge)
  // as a frozen object; this module never mutates it, and the structural type is
  // the documented slice of `PreloadApi` the panel subscribes through.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above; the structural slice is the documented part of `PreloadApi` the panel uses.
  const bridge = (globalThis as unknown as { readonly lounge?: PanelBridge })
    .lounge;

  if (bridge === undefined) {
    setStatus("Bridge unavailable: no live state");
    return;
  }

  try {
    bridge.subscribe("state-snapshot", render, () => {
      setStatus("The app rejected the last snapshot");
    });
  } catch {
    setStatus("Bridge unavailable: no live state");
    return;
  }

  setStatus(WAITING);
};
