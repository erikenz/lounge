import { createPreloadApi, loungeChannels } from "@lounge/ipc";
import { contextBridge, ipcRenderer } from "electron";

import type { LoungeMusicApi } from "../shared/api";
import { startVideoHook } from "./video-hook";

/**
 * Sandbox-compatible preload.
 *
 * The page gets exactly one object: the frozen, channel-whitelisted API built by
 * `createPreloadApi`. `ipcRenderer` never escapes this file, and every message
 * is schema-validated on both sides.
 *
 * The video hook below is the only DOM access in the app. It only runs on the
 * music.youtube.com page, so the local debug overlay (which shares this preload)
 * never polls for a `<video>`.
 */

const MUSIC_ORIGIN = "https://music.youtube.com";

const api: LoungeMusicApi = createPreloadApi(ipcRenderer, loungeChannels);

contextBridge.exposeInMainWorld("lounge", api);

if (window.location.origin === MUSIC_ORIGIN) {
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
    });
  } catch {
    // Never throw out of the preload: a broken hook must not break the page.
  }
}
