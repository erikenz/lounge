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

import { createComponent } from "./component";
import { configSchema, readConfig } from "./config";
import { createPageLyrics } from "./page";
import { renderSyncedLyricsPanelHtml } from "./panel";
import {
  DISPLAY_PATH,
  FONT_SIZE_PATH,
  FONT_SIZE_STEP,
  KNOWN_LANGUAGES_PATH,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  PROVIDER_PATH,
  TARGET_LANG_PATH,
  TRANSLATE_PATH,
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
      key: PROVIDER_PATH,
      label: "Lyrics provider",
      options: [{ label: "LRCLIB (lrclib.net)", value: "lrclib" }],
      type: "select",
    },
    {
      key: TRANSLATE_PATH,
      label: "Translate lyrics (sends lyric text to Google Translate)",
      type: "boolean",
    },
    {
      key: TARGET_LANG_PATH,
      label: "Target language (e.g. en, pt-BR)",
      type: "string",
    },
    {
      // One scalar field on purpose: the settings contract has no array type,
      // so the plugin splits this into the stored `knownLanguages` array.
      key: KNOWN_LANGUAGES_PATH,
      label: "Languages you speak (comma-separated codes)",
      type: "string",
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

/** How often the running plugin re-reads `display`, in milliseconds. */
const DISPLAY_POLL_MS = 1000;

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
  readonly ensure: (ctx: PluginContext) => void;
}

const panels = new WeakMap<PluginContext, PanelController>();

const panelFor = (ctx: PluginContext): PanelController => {
  const existing = panels.get(ctx);
  if (existing !== undefined) {
    return existing;
  }
  let handle: OverlayHandle | undefined;
  const controller: PanelController = {
    close: () => {
      handle?.close();
      handle = undefined;
    },
    ensure: (target) => {
      if (handle !== undefined) {
        return;
      }
      handle = target.overlay("panel", panelOptions(target));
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
 * `display` is re-read on a slow poll rather than on a config notification
 * (the kit's config store has no subscriber), because moving between the three
 * surfaces has to work while the plugin runs: that is what makes the picker's
 * pop-out button (`⧉`, which writes `display=window` from the page) a single
 * click, and what lets the settings select take effect without disabling and
 * re-enabling the plugin.
 */
const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const disposeFetch = createComponent()(ctx);
  const panel = panelFor(ctx);
  let { display } = readConfig(ctx);
  let disposePage =
    display === "window" ? undefined : createPageLyricsLayer(ctx);

  const timer = setInterval(() => {
    const next = readConfig(ctx).display;
    if (next === display) {
      return;
    }
    display = next;
    if (next === "window") {
      // The layer becomes the seam's remembered script, so it is torn down
      // before the panel opens rather than left behind under the window.
      disposePage?.();
      disposePage = undefined;
      panel.ensure(ctx);
      return;
    }
    panel.close();
    // Rebuilt, not re-pointed: the layer reads its surface out of the config it
    // was installed with, and `tab` and `page` are two different payloads.
    disposePage?.();
    disposePage = createPageLyricsLayer(ctx);
  }, DISPLAY_POLL_MS);
  // Electron's main process has nothing to keep alive, but a timer nobody clears
  // is the kind of leak tests notice.
  timer.unref?.();

  return () => {
    clearInterval(timer);
    disposePage?.();
    if (typeof disposeFetch === "function") {
      disposeFetch();
    }
    panels.delete(ctx);
  };
};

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
