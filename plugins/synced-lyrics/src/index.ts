/**
 * `synced-lyrics`: a panel that shows the track's lyrics and follows the music.
 *
 * The app already has the lyrics — the integration core turns YouTube's timed
 * transcript cues into `lyrics: { kind: "timed", lines }`, and a description shelf
 * into `{ kind: "static", text }` — so this plugin owns no data path of its own.
 * It subscribes to `state-snapshot`, keeps the current line highlighted and
 * auto-scrolled, and that is the whole plugin unless the user turns translation
 * on.
 *
 * Translation is opt-in and belongs to the panel, not the main process: the
 * panel is where the lyric text is on screen, so it is where one batched request
 * per lyric set is made (see `./panel-runtime`, and the plugin README for the
 * privacy note). No component is needed: nothing runs until the panel exists.
 */
import type {
  PluginContext,
  PluginDefinition,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import { configSchema, readConfig } from "./config";
import { renderSyncedLyricsPanelHtml } from "./panel";
import { TARGET_LANG_PATH, TRANSLATE_PATH } from "./paths";

const PANEL_WIDTH = 360;
const PANEL_HEIGHT = 420;

const settings: SettingsDescriptor = {
  fields: [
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
  ],
};

const overlay = (ctx: PluginContext): Promise<void> => {
  ctx.overlay("panel", {
    height: PANEL_HEIGHT,
    html: renderSyncedLyricsPanelHtml(readConfig(ctx)),
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  config: { schema: configSchema },
  description:
    "Shows the track's lyrics with the current line highlighted; optional translations.",
  id: "synced-lyrics",
  name: "Synced lyrics",
  overlay,
  settings,
};

export default plugin;
