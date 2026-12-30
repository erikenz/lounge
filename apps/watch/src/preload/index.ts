import { createPreloadApi } from "@lounge/ipc";
import type { ThemeState } from "@lounge/ipc";
import { OVERLAY_WINDOW_ARGUMENT } from "@lounge/shell/overlay-window";
import { applyThemeState } from "@lounge/ui/theme";
import { contextBridge, ipcRenderer, webFrame } from "electron";

import type { LoungeWatchApi } from "../shared/api";
import { watchChannels } from "../shared/channels";
import { YOUTUBE_ORIGIN } from "../shared/youtube-origin";
import { installPageTransport, requestTransportAction } from "./media-session";
import { startVideoHook } from "./video-hook";

/**
 * Sandbox-compatible preload.
 *
 * The page gets exactly one object: the frozen, channel-whitelisted API built
 * by `createPreloadApi`. `ipcRenderer` never escapes this file, and every
 * message is schema-validated on both sides. The same file is loaded by every
 * window the app opens, plugin overlays included — that shared bridge is how an
 * overlay panel sends its `plugin-command` back to main.
 */

const api: LoungeWatchApi = createPreloadApi(ipcRenderer, watchChannels, {
  subscriptionChannel: "subscription-command",
});

try {
  api.subscribe(
    "theme-state",
    (state: ThemeState) => {
      applyThemeState(document, state);
    },
    (failure) => {
      console.warn(
        "[lounge-watch] theme state rejected",
        failure.code,
        failure.message
      );
    }
  );
} catch {
  // The page keeps the built-in stylesheet defaults.
}

contextBridge.exposeInMainWorld("lounge", api);

const isOverlayWindow = process.argv.includes(OVERLAY_WINDOW_ARGUMENT);

if (!isOverlayWindow && window.location.origin === YOUTUBE_ORIGIN) {
  // Before the page's own scripts run: the transport capture has to exist in
  // the page's world first, because the handlers it remembers are the page's.
  try {
    installPageTransport({
      execute: (source) => webFrame.executeJavaScript(source),
      warn: (message) => {
        console.warn(`[lounge-watch] ${message}`);
      },
    });
  } catch {
    // A page we cannot reach has no transport; the hook reports that per call.
  }

  try {
    startVideoHook({
      document,
      emitEvent: (event) => {
        void api.invoke("video-event", event).catch(() => null);
      },
      emitHealth: (health) => {
        void api.invoke("video-health", health).catch(() => null);
      },
      subscribeCommands: (handler) =>
        api.subscribe("playback-command", handler, (failure) => {
          console.warn(
            "[lounge-watch] playback command rejected",
            failure.code,
            failure.message
          );
        }),
      requestTransport: (action) => requestTransportAction(document, action),
      subscribeTransport: (handler) =>
        api.subscribe("transport-command", handler, (failure) => {
          console.warn(
            "[lounge-watch] transport command rejected",
            failure.code,
            failure.message
          );
        }),
    });
  } catch {
    // Never throw out of the preload: a broken hook must not break the page.
  }
}
