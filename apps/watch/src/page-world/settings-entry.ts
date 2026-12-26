/**
 * Main-world entry for the in-page settings dialog.
 *
 * The watch page runs with `contextIsolation: true`, so its preload lives in
 * an isolated world where `customElements` is `null`. The design system's
 * custom elements are registered by the page UI runtime main injects first
 * (`main/page-ui.ts`); this bundle is injected into the same main world by
 * `main/settings-page.ts` and reaches main through the frozen `window.lounge`
 * bridge page plugins use.
 */
import type { LoungeWatchApi } from "../shared/api";
import { startSettingsDialog } from "./settings-dialog";

/** Marks this document as already carrying the dialog component. */
const GLOBAL_KEY = "__loungeWatchSettingsDialog" as const;

interface SettingsDialogGlobal {
  readonly stop: () => void;
}

interface SettingsWindow extends Window {
  readonly lounge?: LoungeWatchApi;
  [GLOBAL_KEY]?: SettingsDialogGlobal;
}

const warn = (message: string): void => {
  console.warn(`[lounge-watch] ${message}`);
};

const scope = window as SettingsWindow;

if (scope[GLOBAL_KEY] === undefined && scope.lounge !== undefined) {
  const api = scope.lounge;

  const dialog = startSettingsDialog({
    document,
    sendApp: async (command) => {
      await api.invoke("app-command", command);
    },
    sendSettings: async (command) => {
      await api.invoke("settings-command", command);
    },
    subscribeAppState: (handler) =>
      api.subscribe("app-state", handler, (failure) => {
        warn(`app state rejected (${failure.code}): ${failure.message}`);
      }),
    subscribePluginState: (handler) =>
      api.subscribe("plugin-state", handler, (failure) => {
        warn(`plugin state rejected (${failure.code}): ${failure.message}`);
      }),
    subscribeSettingsDialog: (handler) =>
      api.subscribe("settings-dialog", handler, (failure) => {
        warn(
          `settings dialog command rejected (${failure.code}): ${failure.message}`
        );
      }),
    warn,
  });

  scope[GLOBAL_KEY] = { stop: dialog.stop };
}
