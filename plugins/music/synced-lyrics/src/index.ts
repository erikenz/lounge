/**
 * `synced-lyrics`: a panel that shows the track's lyrics and follows the music.
 *
 * The app already delivers a track's lyrics on its own — the integration core
 * turns YouTube's timed transcript cues into `lyrics: { kind: "timed", lines }`
 * and a description shelf into `{ kind: "static", text }`. The panel subscribes
 * to `state-snapshot`, keeps the current line highlighted and auto-scrolls.
 *
 * What the app cannot produce is a *synced* lyric for a track whose lyrics tab
 * only ever serves text: YouTube's shelf is static. So the plugin's component
 * asks LRCLIB for timed lyrics on track start (`./component`, `./provider`) and
 * writes them into the same `lyrics` field, where the panel already knows how to
 * render them. It is one-way and additive: no timed lyrics means no write, and
 * a timed set the resolver wrote itself is never replaced.
 *
 * Translation is opt-in and belongs to the panel, not the main process: the
 * panel is where the lyric text is on screen, so it is where one batched request
 * per lyric set is made (see `./panel-runtime`, and the plugin README for the
 * privacy note). Timed and static sets translate the same way.
 */
import type {
  OverlayHandle,
  OverlayOptions,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";
import { PluginKitError } from "@lounge/plugin-kit";

import { createComponent } from "./component";
import { configSchema, readConfig } from "./config";
import { KNOWN_LANGUAGE_OPTIONS, TARGET_LANGUAGE_OPTIONS } from "./languages";
import { createPageLyrics } from "./page";
import { renderSyncedLyricsPanelHtml } from "./panel";
import {
  DEEPL_API_KEY_PATH,
  DISPLAY_PATH,
  FALLBACK_PATH,
  FONT_SIZE_PATH,
  FONT_SIZE_STEP,
  KNOWN_LANGUAGES_PATH,
  LIBRETRANSLATE_API_KEY_PATH,
  LIBRETRANSLATE_URL_PATH,
  MAX_FONT_SIZE,
  MIXED_LANGUAGE_PATH,
  MIN_FONT_SIZE,
  PROVIDER_PATH,
  TARGET_LANG_PATH,
  TRANSLATE_PATH,
  TRANSLATION_PROVIDER_PATH,
} from "./paths";

const PANEL_WIDTH = 360;
const PANEL_HEIGHT = 420;
/**
 * Right-hand column on a 1920x1080 desktop: the one panel worth reading while
 * the video plays, so it gets the space next to it instead of the tray of small
 * panels on the left. Also the only resizable overlay: more lines is the point.
 */
const DEFAULT_POSITION = { x: 1440, y: 80 } as const;

const settings: SettingsDescriptor = {
  fields: [
    {
      // The one setting that changes the surface rather than its content, so it
      // is first. It is also the one setting that takes effect while the plugin
      // is running: the pop-out button in the lyrics tab writes exactly this
      // value, and the component reacts (see `component` below).
      key: DISPLAY_PATH,
      label: "Lyrics display",
      options: [
        { label: "In lyrics tab", value: "tab" },
        { label: "Fixed overlay", value: "page" },
        { label: "Floating window", value: "window" },
      ],
      type: "select",
    },
    {
      // The default the lyrics tab's own picker starts a track on; the picker
      // can override it per song, which is the point: a provider that fails on
      // one track should not cost a trip into settings.
      key: PROVIDER_PATH,
      label: "Default lyrics provider",
      options: [
        { label: "Auto", value: "auto" },
        { label: "LRCLIB", value: "lrclib" },
        { label: "NetEase", value: "netease" },
        { label: "YouTube Music", value: "youtube" },
      ],
      type: "select",
    },
    {
      // The fallback switch: checked (the default), a provider that cannot
      // answer a track with synced lyrics hands it to the next one; unchecked,
      // the configured provider's own answer stands — YouTube Music's plain
      // text stays plain (with an explanation on screen), and a provider with
      // nothing says so instead of letting another answer in its place.
      key: FALLBACK_PATH,
      label:
        "Fall back to other providers when the default has no synced lyrics",
      type: "boolean",
    },
    {
      key: TRANSLATE_PATH,
      label: "Translate lyrics (sends lyric text to the selected provider)",
      type: "boolean",
    },
    {
      key: MIXED_LANGUAGE_PATH,
      label: "Translate mixed-language lines",
      type: "boolean",
    },
    {
      key: TRANSLATION_PROVIDER_PATH,
      label: "Translation provider",
      options: [
        { label: "Google Translate", value: "google" },
        { label: "DeepL", value: "deepl" },
        { label: "LibreTranslate", value: "libretranslate" },
      ],
      type: "select",
    },
    {
      key: DEEPL_API_KEY_PATH,
      label: "DeepL API key",
      type: "string",
    },
    {
      key: LIBRETRANSLATE_URL_PATH,
      label: "LibreTranslate URL (e.g. http://localhost:5000)",
      type: "string",
    },
    {
      key: LIBRETRANSLATE_API_KEY_PATH,
      label: "LibreTranslate API key (optional)",
      type: "string",
    },
    {
      // The one choice a typo could silently break (a rejected write is only a
      // status line), and one of 249 options, so it renders as a searchable
      // combobox (the dialog's `searchable` flag) over Google Translate's own
      // language table instead of free text. The schema regex stays as the
      // backstop for hand-edited configs (`./config`).
      key: TARGET_LANG_PATH,
      label: "Translation target language",
      options: TARGET_LANGUAGE_OPTIONS,
      searchable: true,
      type: "select",
    },
    {
      // A multi-select over the base codes the endpoint's detected source can
      // reduce to; the control sends the picked codes as the stored array and
      // the schema keeps normalising anything else (`./config`).
      key: KNOWN_LANGUAGES_PATH,
      label: "Languages you speak",
      options: KNOWN_LANGUAGE_OPTIONS,
      type: "multi-select",
    },
    {
      key: FONT_SIZE_PATH,
      label: "Lyrics font size (px)",
      max: MAX_FONT_SIZE,
      min: MIN_FONT_SIZE,
      step: FONT_SIZE_STEP,
      type: "number",
    },
  ],
};

const createPageLyricsLayer = createPageLyrics();

/** The options the panel window opens with, from the config as it is now. */
const panelOptions = (ctx: PluginContext): OverlayOptions => ({
  defaultPosition: DEFAULT_POSITION,
  height: PANEL_HEIGHT,
  html: renderSyncedLyricsPanelHtml(readConfig(ctx)),
  resizable: true,
  width: PANEL_WIDTH,
});

/**
 * The panel this plugin currently has open, per context.
 *
 * Two paths open it — the startup `overlay` hook and the component's reaction to
 * a `display` change — and both must agree on whether it is open: `ctx.overlay`
 * refuses a second window under the same name, and the component has to be able
 * to close the one the startup path opened. Keyed by context so a test's fake
 * context never sees another's window.
 */
interface PanelController {
  readonly close: () => void;
  readonly dispose: () => void;
  /**
   * Opens the panel, or focuses it when it is already up, and reports the window
   * going away — the user's own close button included — to `onClosed`.
   */
  readonly ensure: (ctx: PluginContext, onClosed?: () => void) => void;
}

const panels = new WeakMap<PluginContext, PanelController>();

const isDuplicateOverlay = (error: unknown): boolean =>
  error instanceof PluginKitError && error.code === "duplicate-overlay";

/**
 * Puts the display back on the lyrics tab, unless the user already chose another
 * surface: a window closed *after* the setting moved to `page` must not undo it
 * with a `tab` write of its own.
 */
const returnToTab = (ctx: PluginContext): void => {
  if (readConfig(ctx).display === "window") {
    ctx.set(DISPLAY_PATH, "tab");
  }
};

const panelFor = (ctx: PluginContext): PanelController => {
  const existing = panels.get(ctx);
  if (existing !== undefined) {
    return existing;
  }
  let handle: OverlayHandle | undefined;
  /** Set by the component's disposer: a window that closes after the plugin was
   *  disabled must not write config for a plugin that is no longer running. */
  let disposed = false;
  const controller: PanelController = {
    close: () => {
      // Cleared first: closing notifies this controller, and the notification
      // reads a stale handle as "somebody else's window".
      const open = handle;
      handle = undefined;
      open?.close();
    },
    dispose: () => {
      disposed = true;
    },
    ensure: (target, onClosed) => {
      if (disposed) {
        return;
      }
      const open = handle;
      if (open !== undefined) {
        // A second pop-out request with a panel already up is a focus request:
        // the window is showing exactly what was asked for.
        open.focus();
        return;
      }
      let opened: OverlayHandle;
      try {
        opened = target.overlay("panel", panelOptions(target));
      } catch (error: unknown) {
        // A window this plugin does not track already owns the name. Nothing can
        // be focused and nothing can be opened, so the request is dropped rather
        // than thrown out of the poll that made it.
        if (!isDuplicateOverlay(error)) {
          throw error;
        }
        return;
      }
      handle = opened;
      opened.onClosed(() => {
        if (handle === opened) {
          handle = undefined;
        }
        if (!disposed) {
          (
            onClosed ??
            (() => {
              returnToTab(target);
            })
          )();
        }
      });
    },
  };
  panels.set(ctx, controller);
  return controller;
};

/**
 * The plugin's main-process half: timed lyrics in, and — unless the surface is
 * the floating panel — that store straight into the music page, where
 * `./layer-runtime` draws it inside the lyrics tab (or in the fixed box).
 *
 * Two independent parts with one disposer: the component owns the LRCLIB lookup
 * (and only writes the store), the page renderer owns the layer (and only reads
 * the store).
 *
 * Every field the layer reads is followed through `ctx.onConfigChange` — the
 * plugin-scoped slice of the kit's config store — so a write from anywhere (the
 * settings dialog, the picker's pop-out button `⧉`, which asks for
 * `display=window` from the page through the same `ctx.set`) takes effect on
 * the spot, with no polling timer running between changes. The page layer is
 * recreated on a change rather than updated in place: it reads its config once
 * at install, and the recreation is cheap — the layer installer is idempotent
 * and re-applies to the node already on screen.
 *
 * Closing the floating window is the one transition that is not a poll: the
 * window's own `closed` event returns `display` to the tab, so the lyrics come
 * back to the pane instead of leaving a config that asks for a window nobody can
 * see (and a ⧉ that can never open another one).
 */
const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const disposeFetch = createComponent()(ctx);
  const panel = panelFor(ctx);
  let config = readConfig(ctx);
  let disposePage =
    config.display === "window" ? undefined : createPageLyricsLayer(ctx);

  /**
   * The user dismissed the floating window.
   *
   * Handled here rather than on the next poll: the config write and the layer
   * install have to land together, or a click on a stale ⧉ in between would see
   * `display=window` with no window and nothing tracking one.
   */
  const onPanelClosed = (): void => {
    if (disposed) {
      return;
    }
    returnToTab(ctx);
    config = readConfig(ctx);
    if (config.display !== "window") {
      disposePage ??= createPageLyricsLayer(ctx);
    }
  };

  let disposed = false;
  const unsubscribeConfig = ctx.onConfigChange(() => {
    const next = readConfig(ctx);
    if (
      next.display === config.display &&
      next.fontSize === config.fontSize &&
      next.provider === config.provider &&
      next.targetLang === config.targetLang &&
      next.translate === config.translate &&
      next.translateMixedLanguage === config.translateMixedLanguage &&
      next.translationProvider === config.translationProvider &&
      next.deeplApiKey === config.deeplApiKey &&
      next.libreTranslateUrl === config.libreTranslateUrl &&
      next.libreTranslateApiKey === config.libreTranslateApiKey &&
      isSameList(next.knownLanguages, config.knownLanguages)
    ) {
      return;
    }
    const wasWindow = config.display === "window";
    config = next;
    const isWindow = next.display === "window";

    if (isWindow !== wasWindow) {
      if (isWindow) {
        // The layer becomes the seam's remembered script, so it is torn down
        // before the panel opens rather than left behind under the window.
        disposePage?.();
        disposePage = undefined;
        panel.ensure(ctx, onPanelClosed);
      } else if (wasWindow) {
        // Leaving the window: the layer was torn down on the way in, and the
        // panel-closed callback may already have rebuilt it (the notification
        // ordering decides), so the guard — not a fresh assignment — keeps
        // the count at one.
        panel.close();
        disposePage ??= createPageLyricsLayer(ctx);
      } else {
        // Tab <-> page: the same layer instance froze the old mode at install,
        // so it is rebuilt rather than re-applied.
        disposePage?.();
        disposePage = createPageLyricsLayer(ctx);
      }
      return;
    }

    // Same surface, different content: a fresh layer instance reads the new
    // config (translations, languages, size, default provider) and re-applies
    // onto the node the old one left on screen.
    if (!isWindow) {
      disposePage?.();
      disposePage = createPageLyricsLayer(ctx);
    }
  });

  return () => {
    disposed = true;
    unsubscribeConfig();
    disposePage?.();
    // Before the runtime closes the window: the close that follows must not
    // write config for a plugin that is being torn down.
    panel.dispose();
    panels.delete(ctx);
    if (typeof disposeFetch === "function") {
      disposeFetch();
    }
  };
};

/** Whether two known-language lists hold the same codes, order included. */
const isSameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((code, index) => code === b[index]);

/**
 * The overlay panel, opened only for `display=window`.
 *
 * The panel is the plugin's own `data:` document; with the in-page layer as the
 * default there is nothing to float, and a window nobody asked for would sit on
 * top of the interface the user is watching.
 */
const overlay = (ctx: PluginContext): Promise<void> => {
  if (readConfig(ctx).display === "window") {
    panelFor(ctx).ensure(ctx);
  }
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  // The in-page lyrics layer (`./page` → `./layer-runtime`) builds DOM inside
  // the music page through `inject.page`, so the consent flow has to treat this
  // plugin as page-injecting.
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  description:
    "Shows the track's lyrics inside the video window with the current line highlighted; optional translations.",
  id: "synced-lyrics",
  name: "Synced lyrics",
  overlay,
  settings,
};

export default plugin;
