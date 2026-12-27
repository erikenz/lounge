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
import { setLanguage } from "@lounge/i18n";
import type { UpdateState, UpdateToastCommand } from "@lounge/ipc";
import { startUpdateToast } from "@lounge/ui/update-toast";

import type { LoungeWatchApi } from "../shared/api";
import { updateToastLabels, watchUpdateToastView } from "../shared/update-copy";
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

  const sendUpdateToast = async (
    command: UpdateToastCommand
  ): Promise<void> => {
    try {
      await api.invoke("update-toast-command", command);
    } catch (error: unknown) {
      warn(
        `update toast command failed: ${error instanceof Error ? error.message : "unknown error"}`
      );
    }
  };

  const toast = startUpdateToast<UpdateState>({
    document,
    labels: updateToastLabels(),
    send: (command) => {
      void sendUpdateToast(command);
    },
    subscribe: (handler) =>
      api.subscribe("update-state", handler, (failure) => {
        warn(`update state rejected (${failure.code}): ${failure.message}`);
      }),
    view: watchUpdateToastView,
    warn,
  });

  const unsubscribeAppState = api.subscribe(
    "app-state",
    (state) => {
      setLanguage(state.language);
      toast.refresh();
    },
    (failure) => {
      warn(`app state rejected (${failure.code}): ${failure.message}`);
    }
  );

  const dialog = startSettingsDialog({
    document,
    sendApp: async (command) => {
      await api.invoke("app-command", command);
    },
    sendSettings: async (command) => {
      await api.invoke("settings-command", command);
    },
    sendUpdate: async (command) => {
      await api.invoke("update-command", command);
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
    subscribeUpdateState: (handler) =>
      api.subscribe("update-state", handler, (failure) => {
        warn(`update state rejected (${failure.code}): ${failure.message}`);
      }),
    warn,
  });

  scope[GLOBAL_KEY] = {
    stop: () => {
      unsubscribeAppState();
      dialog.stop();
      toast.stop();
    },
  };
}
