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
  PluginContext,
  PluginDefinition,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import { createComponent } from "./component";
import { configSchema, readConfig } from "./config";
import { renderSyncedLyricsPanelHtml } from "./panel";
import {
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

const overlay = (ctx: PluginContext): Promise<void> => {
  ctx.overlay("panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderSyncedLyricsPanelHtml(readConfig(ctx)),
    resizable: true,
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  component: createComponent(),
  config: { schema: configSchema },
  description:
    "Shows the track's lyrics with the current line highlighted; optional translations.",
  id: "synced-lyrics",
  name: "Synced lyrics",
  overlay,
  settings,
};

export default plugin;
