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
import { YOUTUBE_SELECTORS } from "@lounge/core";
import type { PluginContext, PluginDisposer } from "@lounge/plugin-kit";
import {
  asListData,
  buildSkeleton,
  buildTemplate,
  CHEVRON,
  createSearchSelect,
  EMPTY_TEXT,
  isStringValue,
  isStringValueList,
  LOUNGE_UI_STYLES,
} from "@lounge/ui";

import { computeActiveLineIndex } from "./active-line";
import { isLookingUp, isRetrying, setSourceOf } from "./component";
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
    /** Names the track to the component's in-flight lookup set. */
    readonly videoId: string;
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

/**
 * The design system's picker, as source the page program can run.
 *
 * The layer's picker is the same `createSearchSelect` the settings dialog
 * builds, but the layer is serialised into the page and imports do not
 * survive serialisation. Two facts make a bundler unnecessary:
 *
 * - the factories are pure DOM code, so their `Function.prototype.toString`
 *   is complete source (the same discipline the hooks use); and
 * - the music page's registry already HAS the `ui-combobox` elements — the
 *   app's preload registers them into the page's registry (which survives
 *   YouTube's custom-elements adapter) before any component is built.
 *
 * So the program embeds the factory functions and the stylesheet text; the
 * layer decides between the design-system control and its native `<select>`
 * by checking the registry, which also covers hosts without the preload.
 */
const designSystemSource = (): string =>
  [
    // The factory and every helper AND value it closes over, bound at their
    // own names: the serialised bodies reference them as module-scope values,
    // so the page needs the same names in scope. (None collide with the
    // layer's own locals.)
    `const CHEVRON = ${JSON.stringify(CHEVRON)};`,
    `const EMPTY_TEXT = ${JSON.stringify(EMPTY_TEXT)};`,
    `const buildSkeleton = ${buildSkeleton.toString()};`,
    `const buildTemplate = ${buildTemplate.toString()};`,
    `const asListData = ${asListData.toString()};`,
    `const isStringValue = ${isStringValue.toString()};`,
    `const isStringValueList = ${isStringValueList.toString()};`,
    `const createSearchSelect = ${createSearchSelect.toString()};`,
    // The stylesheet as a JS value, not a bare statement: raw CSS text is not
    // valid script, so it ships as a const the layer's style node reads.
    `const loungeUiStyles = ${JSON.stringify(LOUNGE_UI_STYLES)};`,
  ].join("\n");

/**
 * The pure functions and design-system pieces the serialised layer is handed.
 *
 * The factory ships as source too (see `designSystemSource`): the layer's
 * picker is the settings dialog's control, built in the page against the
 * elements the app's preload registered there.
 */
const hooksSource = (): string =>
  [
    `computeActiveLineIndex: ${computeActiveLineIndex.toString()}`,
    `createSearchSelect: ${createSearchSelect.toString()}`,
    `fillLyricRow: ${fillLyricRow.toString()}`,
    `requestPopout: ${requestPopout.toString()}`,
    `requestProvider: ${requestProvider.toString()}`,
    `styles: ${JSON.stringify(LOUNGE_UI_STYLES)}`,
    `selectors: ${JSON.stringify(YOUTUBE_SELECTORS)}`,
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
    // The design system's factory + stylesheet, as source: pure DOM code, so
    // serialisation carries it intact (see designSystemSource's doc).
    designSystemSource(),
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
  lyrics: ReturnType<typeof rowsFor>,
  ctx: PluginContext
): LyricsPayload => ({
  fontSize: config.fontSize,
  lyrics: lyrics === null ? null : { kind: lyrics.kind, rows: lyrics.rows },
  mode: config.display === "tab" ? "tab" : "page",
  provider: config.provider,
  source: displayedSource(ctx, state.track?.videoId ?? "", lyrics),
  status: statusFor(
    state,
    config,
    lyrics,
    isLookingUp(ctx, state.track?.videoId ?? "") ||
      isRetrying(ctx, state.track?.videoId ?? "")
  ),
  emptyHint: emptyHintFor(
    config,
    lyrics,
    isLookingUp(ctx, state.track?.videoId ?? "") ||
      isRetrying(ctx, state.track?.videoId ?? "")
  ),
  track: state.track === null ? null : { ...state.track },
});

/**
 * The empty state's wording, honest about where the lookup stands: while the
 * component's chain is still running the tab says so; only once it answered
 * nothing does the status claim there are no synced lyrics. The layer keeps
 * this status visible in the YouTube fallback view, where an unexplained
 * blank would read as broken.
 */
const emptyStatus = (empty: boolean, lookingUp: boolean): string => {
  if (!empty) {
    return "";
  }
  return lookingUp ? "Looking up lyrics…" : "No synced lyrics found";
};

/** The picker's names, as the status line uses them. */
const PROVIDER_LABELS: Record<string, string> = {
  lrclib: "LRCLIB",
  netease: "NetEase",
  youtube: "YouTube Music",
};

/**
 * The empty state's guidance line.
 *
 * No rows and nothing in flight: the listener should know the pane is not
 * stuck — the configured provider decided this, and either the picker above
 * or the fallback switch changes it. While a lookup runs there is nothing to
 * decide yet, so no hint.
 *
 * @param config - the plugin config, the fallback switch included
 * @param lyrics - the rows already parsed, or null
 * @param lookingUp - whether a lookup or retry is in flight
 * @returns the hint, empty when it would be noise
 */
const emptyHintFor = (
  config: SyncedLyricsConfig,
  lyrics: ReturnType<typeof rowsFor>,
  lookingUp: boolean
): string => {
  if (lyrics !== null || lookingUp) {
    return "";
  }
  return "Pick another provider above, or allow fallback in the plugin settings.";
};

/**
 * The status line, naming the configured provider when it alone was asked.
 *
 * With the fallback switch off, "no synced lyrics found" would read as a
 * lookup that failed all sources, while it only asked one — the line says
 * which. A static shelf under the YouTube Music default with the switch off
 * is that provider's own record: the plain text stays on screen (it is the
 * answer the listener chose), and the status explains the missing sync.
 *
 * @param state - the store snapshot being worded
 * @param config - the plugin config, provider and switch included
 * @param lyrics - the rows already parsed, or null
 * @param lookingUp - whether a lookup or retry is in flight
 * @returns the status line, empty when nothing needs saying
 */
const statusFor = (
  state: StoreState,
  config: SyncedLyricsConfig,
  lyrics: ReturnType<typeof rowsFor>,
  lookingUp: boolean
): string => {
  if (lyrics !== null) {
    const onlyThisProvider =
      lyrics.kind === "static" &&
      config.provider === "youtube" &&
      !config.fallback &&
      !lookingUp;
    return onlyThisProvider
      ? `${PROVIDER_LABELS.youtube} has no synced lyrics for this track — showing plain lyrics`
      : "";
  }
  const empty = state.lyrics === null;
  if (!empty || lookingUp) {
    return emptyStatus(empty, lookingUp);
  }
  const label = PROVIDER_LABELS[config.provider];
  if (!config.fallback && label !== undefined) {
    return `${label} has no synced lyrics for this track`;
  }
  return emptyStatus(empty, lookingUp);
};

/**
 * Which provider the displayed timed set came from, as the layer's picker
 * shows it.
 *
 * The store's lyric shape is app-owned and carries no provider, so the
 * component records the source of the set it wrote beside the context, and
 * this path reads it back. A static set is YouTube's own text — the shelf —
 * and so is "no lyrics": both display `youtube`.
 */
/**
 * Which provider the displayed set came from, as the layer's picker shows it.
 *
 * The component records the source of every set it writes (`setSourceOf`): a
 * YouTube Music timed record fetched from the mobile client is YouTube's, not
 * "LRCLIB" — the old guess (`timed → lrclib`) mislabelled the provider's own
 * sync, which is exactly what the picker showed for it. Sets nobody recorded
 * (another writer's) keep the shape guess: timed reads lrclib, the rest
 * youtube.
 *
 * @param ctx - the plugin context
 * @param videoId - the playing track
 * @param lyrics - the rows already parsed, or null
 * @returns the source name the picker displays
 */
const displayedSource = (
  ctx: PluginContext,
  videoId: string,
  lyrics: ReturnType<typeof rowsFor>
): "lrclib" | "netease" | "youtube" =>
  setSourceOf(ctx, videoId) ??
  (lyrics !== null && lyrics.kind === "timed" ? "lrclib" : "youtube");

/**
 * A payload identity: a change here is the only reason to inject again.
 *
 * The lookup state is part of it on purpose: the empty state's wording
 * ("Looking up lyrics…" vs "No synced lyrics found") is not a store slice, so
 * a lookup that ends — or a retry that starts — must re-ship the payload even
 * though the track and lyrics references are unchanged. Without it a failed
 * lookup left "Looking up lyrics…" frozen on screen for the rest of the song
 * (seen live).
 */
export const signatureOf = (
  state: StoreState,
  config: SyncedLyricsConfig,
  lookingUp: boolean
): string =>
  JSON.stringify([
    config.display,
    config.fontSize,
    config.fallback,
    config.knownLanguages,
    config.targetLang,
    config.translate,
    config.translateMixedLanguage,
    config.translationProvider,
    state.track ?? null,
    state.lyrics,
    lookingUp,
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
    /** The last published empty-state wording, so a flip re-ships. */
    let lastLookingUp: boolean | undefined;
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
      // The lookup state is the one exception: it is not a store slice, and a
      // lookup that just ended (or a retry that just started) must re-word the
      // empty state — a failed lookup used to leave "Looking up lyrics…" on
      // screen for the rest of the song. The flip is picked up at the next
      // store tick, at most a second later.
      const lookingUp =
        isLookingUp(ctx, state.track?.videoId ?? "") ||
        isRetrying(ctx, state.track?.videoId ?? "");
      if (
        state.track === lastTrack &&
        state.lyrics === lastLyrics &&
        lookingUp === lastLookingUp
      ) {
        return;
      }
      lastTrack = state.track;
      lastLyrics = state.lyrics;
      lastLookingUp = lookingUp;
      // A new track object with the same content still ships nothing: the
      // signature is the exact throttle, the references are only the fast path.
      const signature = signatureOf(state, config, lookingUp);
      if (signature === shipped) {
        return;
      }
      shipped = signature;
      generation += 1;
      const current = generation;

      const lyrics = rowsFor(state.lyrics);
      const base = basePayload(state, config, lyrics, ctx);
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
          // A successful translation has nothing to say: keep the base
          // status (the provider explanation a plain shelf carries) rather
          // than blanking it. A failed one words the failure instead.
          status: translated.status === "" ? base.status : translated.status,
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
