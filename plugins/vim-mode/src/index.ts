/**
 * `vim-mode`: vim-style keyboard navigation for the music page.
 *
 * The plugin owns no data path. On enable it serialises the page-world engine
 * (`./script`) and asks the app to run it through `ctx.inject`, the one sanctioned
 * way for a plugin to touch the page; on disable it runs the engine's teardown.
 * Nothing is read back: the engine has no report channel, so the app's view of
 * playback stays what CDP and `<video>` events already provide.
 *
 * Config is baked in at install time, like every other plugin here: changed key
 * bindings apply on the next disable/enable cycle, because the engine receives
 * one complete keymap when it is installed.
 *
 * Settings are validated by this plugin's own schema; the vim HUD in the page is
 * the whole UI, so there is no overlay panel. A panel would restate the mode the
 * HUD already shows and the keymap the settings window already edits.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";

import {
  configSchema,
  hintActionPath,
  HINT_ACTIONS,
  keymapPath,
  readConfig,
} from "./config";
import { DEFAULT_KEYMAP, VIM_ACTIONS } from "./keymap";
import { renderVimEngineScript, renderVimEngineTeardownScript } from "./script";

/** The hint action row: a select, because there are exactly two answers. */
const hintActionField = {
  key: hintActionPath,
  label: "Hint action",
  options: HINT_ACTIONS.map((action) => ({
    label: action === "click" ? "Click (links and buttons)" : "Focus only",
    value: action,
  })),
  type: "select" as const,
};

/** One settings row per action, labelled with its default key as a hint. */
const settings: SettingsDescriptor = {
  fields: [
    hintActionField,
    ...VIM_ACTIONS.map((action) => ({
      key: keymapPath(action),
      label: `${action} key (default "${DEFAULT_KEYMAP[action]}")`,
      type: "string" as const,
    })),
  ],
};

/**
 * Installs the engine, and hands back the disposer that removes it.
 *
 * Without `ctx.inject` there is no page to reach: the plugin is inert rather
 * than broken, and says so once in the app log so a bare kit host (or a test
 * context) is easy to explain.
 */
const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject } = ctx;
  if (inject === undefined) {
    console.warn(
      "[lounge-vim-mode] no page-injection seam on this host; vim keys are inactive"
    );
    return undefined;
  }

  void inject.page(renderVimEngineScript(readConfig(ctx)));

  return () => {
    // The teardown REPLACES this plugin's remembered script in the app's seam,
    // which is the whole disable contract: a reload re-runs the uninstaller, so
    // nothing has to be disarmed and no other plugin's re-inject is touched.
    void inject.page(renderVimEngineTeardownScript());
  };
};

const plugin: PluginDefinition = {
  // The engine (`./script`, run through `inject.page`) builds hint markers and
  // the focus ring inside the music page, so the consent flow (DECISIONS 12)
  // has to treat this plugin as page-injecting.
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  description:
    "Vim-style keyboard navigation: scroll, jump to the top, hint-focus or hint-click links and expressions.",
  id: "vim-mode",
  name: "Vim mode",
  settings,
};

export default plugin;

export { configSchema, readConfig } from "./config";
export type { HintAction, VimModeConfig } from "./config";
export { DEFAULT_HINT_ACTION, HINT_ACTIONS } from "./config";
export { DEFAULT_KEYMAP, VIM_ACTIONS } from "./keymap";
