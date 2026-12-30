import { createPreloadApi, loungeChannels } from "@lounge/ipc";
import type { ThemeState, UpdateState, UpdateToastCommand } from "@lounge/ipc";
import { OVERLAY_WINDOW_ARGUMENT } from "@lounge/shell/overlay-window";
import { updateToastView } from "@lounge/shell/update-model";
import { applyThemeState, installLoungeUiStyles } from "@lounge/ui";
import { startUpdateToast } from "@lounge/ui/update-toast";
// Registers the design system's `ui-*` custom elements before any component is
// created: the settings dialog builds its searchable selects from them.
import "@lounge/ui/elements";
import { contextBridge, ipcRenderer, webFrame } from "electron";

import type { LoungeMusicApi } from "../shared/api";
import { MUSIC_ORIGIN } from "../shared/music-origin";
import { installPageTransport, requestTransportAction } from "./media-session";
import { startSettingsDialog } from "./settings-dialog";
import { startVideoHook } from "./video-hook";

/**
 * Sandbox-compatible preload.
 *
 * The page gets exactly one object: the frozen, channel-whitelisted API built by
 * `createPreloadApi`. `ipcRenderer` never escapes this file, and every message
 * is schema-validated on both sides. The same file is loaded by every window the
 * app opens, plugin overlays included — that shared bridge is how an overlay
 * panel sends its `plugin-command` back to main.
 *
 * The video hook below is the only DOM access in the app, and it belongs to the
 * music page alone: it starts only for music.youtube.com and never in a window
 * whose argv carries {@link OVERLAY_WINDOW_ARGUMENT}. The argv check is the
 * explicit gate — an overlay is a `data:` document, so the origin check alone
 * would already exclude it, but a hook that must never poll there deserves both.
 */

// Every `subscribe()` and its `unsubscribe()` report through
// `subscription-command`, so main can aim `state-snapshot` at the windows that
// actually listen — the records only narrow delivery among already-trusted
// windows, and what senders may report at all is main's sender policy.
const api: LoungeMusicApi = createPreloadApi(ipcRenderer, loungeChannels, {
  subscriptionChannel: "subscription-command",
});

const isOverlayWindow = process.argv.includes(OVERLAY_WINDOW_ARGUMENT);

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld("lounge", api);
} else {
  // The music window shares the page's world by design (`app-window.ts`):
  // contextBridge is unavailable there, and none is needed — the same frozen
  // api object becomes the page's `lounge` global. It is the only global this
  // preload leaves behind; `ipcRenderer` stays in module scope.
  (globalThis as { lounge?: LoungeMusicApi }).lounge = api;
}

/** Sends one inbox action from the update toast; a refusal is only logged. */
const sendUpdateToastCommand = async (
  command: UpdateToastCommand
): Promise<void> => {
  try {
    await api.invoke("update-toast-command", command);
  } catch (error: unknown) {
    console.warn("[lounge-music] update toast command failed", error);
  }
};

// Shared Lounge CSS for in-page plugin widgets; injected once before page
// scripts run so they can use the shared design-system classes and tokens.
try {
  installLoungeUiStyles(document);
} catch {
  // A page without a document root simply misses the shared styles.
}

// App theme variables: main pushes them to every window, and the shared
// stylesheet reads them through `var(--lounge-theme-*)`. Applying them on the
// document root also reaches shadow-root dialogs and page-world widgets.
try {
  api.subscribe(
    "theme-state",
    (state: ThemeState) => {
      applyThemeState(document, state);
    },
    (failure) => {
      console.warn(
        "[lounge-music] theme state rejected",
        failure.code,
        failure.message
      );
    }
  );
} catch {
  // No bridge means no theme; the built-in stylesheet defaults still apply.
}

if (!isOverlayWindow && window.location.origin === MUSIC_ORIGIN) {
  // Before the page's own scripts run: the transport capture has to exist in the
  // page's world first, because the handlers it remembers are the page's.
  try {
    installPageTransport({
      execute: (source) => webFrame.executeJavaScript(source),
      warn: (message) => {
        console.warn(`[lounge-music] ${message}`);
      },
    });
  } catch {
    // A page we cannot reach has no transport; the hook reports that per call.
  }

  try {
    startVideoHook({
      document,
      emitEvent: (event) => {
        // `invoke` is the only renderer->main path the bridge exposes; a failed
        // report is never worth throwing into the page for.
        void api.invoke("video-event", event).catch(() => null);
      },
      emitHealth: (health) => {
        void api.invoke("video-health", health).catch(() => null);
      },
      // Main->renderer transport: the hook applies these to the hooked
      // element's standard `volume` / `currentTime` properties.
      subscribeCommands: (handler) =>
        api.subscribe("playback-command", handler, (failure) => {
          console.warn(
            "[lounge-music] playback command rejected",
            failure.code,
            failure.message
          );
        }),
      // Play/pause/next/previous go to the page's own media-session handlers, so
      // the page moves itself instead of the app driving its UI.
      requestTransport: (action) => requestTransportAction(document, action),
      subscribeTransport: (handler) =>
        api.subscribe("transport-command", handler, (failure) => {
          console.warn(
            "[lounge-music] transport command rejected",
            failure.code,
            failure.message
          );
        }),
    });
  } catch {
    // Never throw out of the preload: a broken hook must not break the page.
  }

  // Last, and separately guarded: the update toast is one piece of app UI
  // that lives in this document, so it fails alone and never takes the hook with
  // it. A no-op until main pushes a downloaded update (see `update-toast.ts`).
  try {
    startUpdateToast<UpdateState>({
      document,
      labels: {
        close: () => "Dismiss",
        releaseNotes: () => "Release notes",
      },
      send: (command) => {
        void sendUpdateToastCommand(command);
      },
      subscribe: (handler) =>
        api.subscribe("update-state", handler, (failure) => {
          console.warn(
            "[lounge-music] update state rejected",
            failure.code,
            failure.message
          );
        }),
      view: (state) => updateToastView(state, "Lounge Music"),
      warn: (message) => {
        console.warn(`[lounge-music] ${message}`);
      },
    });
  } catch {
    // A toast that cannot render is not a reason to break the page.
  }

  // Separately guarded too: the in-page settings dialog stays absent until main
  // sends its open command. It subscribes up front so a state push that lands
  // while it is closed is already there when it opens.
  try {
    startSettingsDialog({
      document,
      sendSettings: async (command) => {
        await api.invoke("settings-command", command);
      },
      sendApp: async (command) => {
        await api.invoke("app-command", command);
      },
      sendUpdate: async (command) => {
        await api.invoke("update-command", command);
      },
      subscribeAppState: (handler) =>
        api.subscribe("app-state", handler, (failure) => {
          console.warn(
            "[lounge-music] app state rejected",
            failure.code,
            failure.message
          );
        }),
      subscribePluginState: (handler) =>
        api.subscribe("plugin-state", handler, (failure) => {
          console.warn(
            "[lounge-music] plugin state rejected",
            failure.code,
            failure.message
          );
        }),
      subscribeSettingsDialog: (handler) =>
        api.subscribe("settings-dialog", handler, (failure) => {
          console.warn(
            "[lounge-music] settings dialog command rejected",
            failure.code,
            failure.message
          );
        }),
      subscribeUpdateState: (handler) =>
        api.subscribe("update-state", handler, (failure) => {
          console.warn(
            "[lounge-music] update state rejected",
            failure.code,
            failure.message
          );
        }),
      warn: (message) => {
        console.warn(`[lounge-music] ${message}`);
      },
    });
  } catch {
    // A dialog that cannot render is not a reason to break the page.
  }
}
