/**
 * The in-page display: shipping the store's lyrics into the music page.
 *
 * `display=tab` (the default) means the lyrics live inside YouTube's own lyrics
 * tab: no second window to place, nothing to alt-tab past, and nothing covered —
 * the layer is a child of the tab whose whole purpose is showing lyrics, and it
 * disappears with that tab. `display=page` keeps the fixed box over the right of
 * the page, which is also what tab mode falls back to when the pane is gone;
 * `display=window` keeps the old `data:` overlay panel untouched.
 *
 * The split of work is deliberate:
 *
 * - **This module owns the data.** It subscribes to the store, builds the
 *   finished row list (including the translation, which it fetches itself — see
 *   `./translate-source` for why the page must not), and serialises one script.
 * - **The page owns the pixels.** `./layer-runtime` renders the payload and reads
 *   `video.currentTime`; it makes no request and computes no translation.
 *
 * Every injection carries the whole program: install-if-needed plus payload. That
 * is what makes the app's reload behaviour safe — the page seam remembers the
 * last script per window and runs it again after a full page load, so the last
 * script must be enough to rebuild the layer from nothing. Teardown is injected
 * as a script too, which leaves that same seam holding a script that removes the
 * layer rather than one that would put it back.
 *
 * Updates are throttled by identity: a store notification that changed neither
 * the track nor the lyric set nor the config injects nothing at all, so the
 * playback tick rate never reaches the page.
 */
import type { PluginContext, PluginDisposer } from "@lounge/plugin-kit";

import { computeActiveLineIndex } from "./active-line";
import type { SyncedLyricsConfig } from "./config";
import { readConfig } from "./config";
import {
  installLyricsLayer,
  LYRICS_LAYER_DATA,
  LYRICS_LAYER_INSTALLED,
  LYRICS_LAYER_TEARDOWN,
  LYRICS_LAYER_STATE,
} from "./layer-runtime";
import { requestPopout, requestProvider } from "./picker";
import type { LyricsFetch } from "./provider";
import { fillLyricRow, isKnownLanguage } from "./row-view";
import type { LyricRow, LyricsPayload } from "./row-view";
import { translateRows } from "./translate-source";
import type { TranslationAnswer } from "./translate-source";

/** The lyric list as the store carries it (structural: no app types here). */
type StoreLyrics =
  | {
      readonly kind: "timed";
      readonly lines: readonly {
        readonly startTimeMs: number;
        readonly text: string;
      }[];
    }
  | { readonly kind: "static"; readonly text: string }
  | null;

/** The slice of a state snapshot this module reads. */
interface StoreState {
  readonly lyrics: StoreLyrics;
  readonly track: {
    readonly author: string;
    readonly title: string;
  } | null;
}

/** The store slice the page path needs, so a test can hand in a fake. */
interface PageStateStore {
  readonly get: () => StoreState;
  readonly subscribe: (listener: (state: StoreState) => void) => () => void;
}

export interface PageLyricsOptions {
  /** Injected in tests; the app runs on the main process's `fetch`. */
  readonly fetch?: LyricsFetch;
  /** One line per failure, once per session. Defaults to `console.warn`. */
  readonly log?: (message: string) => void;
  readonly timeoutMs?: number;
}

/** The pure functions the serialised layer is handed, as source. */
const hooksSource = (): string =>
  [
    `computeActiveLineIndex: ${computeActiveLineIndex.toString()}`,
    `fillLyricRow: ${fillLyricRow.toString()}`,
    `requestPopout: ${requestPopout.toString()}`,
    `requestProvider: ${requestProvider.toString()}`,
    // Not called by the layer: shipped with the hidden config so a later
    // requirement can decide to stop at a known source without a new program.
    `isKnownLanguage: ${isKnownLanguage.toString()}`,
  ].join(",\n");

/**
 * The whole page program: the install guard's data slot, the payload, the hooks
 * and the installer call.
 *
 * Wrapped in an IIFE for the reason `vim-mode`'s engine is: a second injection
 * into the same page would otherwise redeclare `hooks` and `payload` in the
 * global lexical scope and fail with a `SyntaxError` before the idempotency
 * guard could run.
 */
export const renderLyricsPageScript = (payload: LyricsPayload): string =>
  [
    "(() => {",
    `const hooks = {\n${hooksSource()}\n};`,
    `const payload = ${JSON.stringify(payload)};`,
    `globalThis.${LYRICS_LAYER_DATA} = payload;`,
    `(${installLyricsLayer.toString()})(payload, hooks);`,
    "})();",
  ].join("\n");

/** The uninstall program, run on disable. */
export const renderLyricsPageTeardownScript = (): string =>
  [
    "(() => {",
    `if (typeof globalThis.${LYRICS_LAYER_TEARDOWN} === 'function') {`,
    `  globalThis.${LYRICS_LAYER_TEARDOWN}();`,
    "}",
    `delete globalThis.${LYRICS_LAYER_STATE};`,
    `delete globalThis.${LYRICS_LAYER_INSTALLED};`,
    `delete globalThis.${LYRICS_LAYER_DATA};`,
    "})();",
  ].join("\n");

/** The store's lyric set as untranslated rows, or `null` when there is none. */
const rowsFor = (
  lyrics: StoreLyrics
): {
  readonly kind: "timed" | "static";
  readonly rows: readonly LyricRow[];
} | null => {
  if (lyrics === null) {
    return null;
  }
  if (lyrics.kind === "static") {
    return {
      kind: "static",
      rows: lyrics.text
        .split("\n")
        .map((text) => ({ startTimeMs: 0, text, translation: null })),
    };
  }
  return {
    kind: "timed",
    rows: lyrics.lines.map((line) => ({
      startTimeMs: line.startTimeMs,
      text: line.text,
      translation: null,
    })),
  };
};

/** Everything the layer needs that is known before any translation arrives. */
const basePayload = (
  state: StoreState,
  config: SyncedLyricsConfig,
  lyrics: ReturnType<typeof rowsFor>
): LyricsPayload => ({
  fontSize: config.fontSize,
  lyrics: lyrics === null ? null : { kind: lyrics.kind, rows: lyrics.rows },
  mode: config.display === "tab" ? "tab" : "page",
  provider: config.provider,
  source: displayedSource(lyrics),
  status: lyrics === null ? "No lyrics" : "",
  track: state.track === null ? null : { ...state.track },
});

/**
 * Which provider the displayed timed set came from, as the layer's picker
 * shows it.
 *
 * The store's lyric shape is app-owned and carries no provider, so the
 * component records the source of the set it wrote beside the context, and
 * this path reads it back. A static set is YouTube's own text — the shelf —
 * and so is "no lyrics": both display `youtube`.
 */
const displayedSource = (
  lyrics: ReturnType<typeof rowsFor>
): "lrclib" | "netease" | "youtube" =>
  lyrics !== null && lyrics.kind === "timed" ? "lrclib" : "youtube";

/** A payload identity: a change here is the only reason to inject again. */
const signatureOf = (state: StoreState, config: SyncedLyricsConfig): string =>
  JSON.stringify([
    config.display,
    config.fontSize,
    config.knownLanguages,
    config.targetLang,
    config.translate,
    state.track ?? null,
    state.lyrics,
  ]);

/** Installs the in-page renderer and keeps it in step with the store.
 *
 * Returns `undefined` when this host cannot show the layer: `display=window`
 * (the overlay panel is the surface), no page seam, or no store. A missing seam
 * is logged once, because a bare kit host is easy to explain and a silent plugin
 * is not.
 */
export const createPageLyrics = (
  options: PageLyricsOptions = {}
): ((ctx: PluginContext) => PluginDisposer | undefined) => {
  const log =
    options.log ??
    ((message: string): void => {
      console.warn(`[synced-lyrics] ${message}`);
    });

  return (ctx: PluginContext): PluginDisposer | undefined => {
    const config = readConfig(ctx);
    if (config.display === "window") {
      // The overlay panel is the surface; the page stays untouched.
      return undefined;
    }
    const { inject } = ctx;
    if (inject === undefined) {
      log("no page-injection seam on this host; in-page lyrics are inactive");
      return undefined;
    }
    // SAFETY: the real store's snapshot is a superset of `StoreState` (it also
    // carries playback and the queue), and a plugin may not depend on the app's
    // state types. Reading the two fields below is all this module ever does.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the app's snapshot is a superset of `StoreState`; only two fields are ever read.
    const stateStore = ctx.stateStore as unknown as PageStateStore;
    const fetchLyrics: LyricsFetch | undefined =
      options.fetch ??
      (typeof globalThis.fetch === "function" ? globalThis.fetch : undefined);

    const translations = new Map<string, TranslationAnswer>();
    let disposed = false;
    /** Signature of the payload last shipped; the throttle. */
    let shipped = "";
    /**
     * The track and lyrics objects behind the last update, as the store carried
     * them; the reference fast path below reads nothing else.
     */
    // `undefined` is the never-published sentinel: the store's own slices are
    // `{ ... } | null`, so it cannot collide with a real update.
    let lastTrack: StoreState["track"] | undefined;
    let lastLyrics: StoreLyrics | undefined;
    /** Bumped per ship, so a late translation cannot overwrite a newer track. */
    let generation = 0;

    const ship = (payload: LyricsPayload): void => {
      if (disposed) {
        return;
      }
      void inject.page(renderLyricsPageScript(payload));
    };

    const publish = (state: StoreState): void => {
      // The reactive store replaces snapshots immutably and keeps unchanged
      // slice references, so a playback tick arrives as a new snapshot whose
      // track and lyrics objects are the very same ones as last time. Nothing
      // in the payload can have changed, and the config here is fixed for the
      // life of this subscription — drop the tick before any serialisation.
      if (state.track === lastTrack && state.lyrics === lastLyrics) {
        return;
      }
      lastTrack = state.track;
      lastLyrics = state.lyrics;
      // A new track object with the same content still ships nothing: the
      // signature is the exact throttle, the references are only the fast path.
      const signature = signatureOf(state, config);
      if (signature === shipped) {
        return;
      }
      shipped = signature;
      generation += 1;
      const current = generation;

      const lyrics = rowsFor(state.lyrics);
      const base = basePayload(state, config, lyrics);
      // The original text goes out first: a translation must never delay the
      // lyrics themselves, and a slow request leaves a readable panel behind.
      ship(base);
      if (lyrics === null || !config.translate) {
        return;
      }

      void (async () => {
        const translated = await translateRows(lyrics.rows, config, {
          cache: translations,
          fetch: fetchLyrics,
          timeoutMs: options.timeoutMs,
        });
        if (disposed || current !== generation) {
          return;
        }
        ship({
          ...base,
          lyrics: { kind: lyrics.kind, rows: translated.rows },
          status: translated.status,
        });
      })();
    };

    publish(stateStore.get());
    const unsubscribe = stateStore.subscribe(publish);

    return () => {
      disposed = true;
      unsubscribe();
      // The teardown REPLACES this plugin's remembered script in the app's seam,
      // so a reload of a disabled plugin re-runs the uninstaller instead of the
      // layer. Nothing to disarm: another plugin's re-inject is its own.
      void inject.page(renderLyricsPageTeardownScript());
    };
  };
};
