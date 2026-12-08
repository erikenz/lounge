import { createPreloadApi, loungeChannels } from "@lounge/ipc";
import { contextBridge, ipcRenderer, webFrame } from "electron";

import type { LoungeMusicApi } from "../shared/api";
import { MUSIC_ORIGIN } from "../shared/music-origin";
import { OVERLAY_WINDOW_ARGUMENT } from "../shared/overlay-window";
import { installPageTransport, requestTransportAction } from "./media-session";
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

const api: LoungeMusicApi = createPreloadApi(ipcRenderer, loungeChannels);

contextBridge.exposeInMainWorld("lounge", api);

const isOverlayWindow = process.argv.includes(OVERLAY_WINDOW_ARGUMENT);

if (!isOverlayWindow && window.location.origin === MUSIC_ORIGIN) {
  // Before the page's own scripts run: the transport capture has to exist in the
  // page's world first, because the handlers it remembers are the page's.
  try {
    installPageTransport({
      execute: (source) => webFrame.executeJavaScript(source),
      warn: (message) => console.warn(`[lounge-music] ${message}`),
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
}
