/**
 * Minimal preload for plugin overlay panels.
 *
 * Overlays are app-owned `data:` documents with no YouTube page to hook and no
 * in-page settings dialog to render. Giving them the full music preload dragged
 * the page UI custom elements and dialog startup into a sandboxed renderer
 * where they cannot initialize; this file exposes exactly the same frozen,
 * channel-whitelisted bridge and nothing else.
 */
import { createPreloadApi, loungeChannels } from "@lounge/ipc";
import type { ThemeState } from "@lounge/ipc";
import { applyThemeState } from "@lounge/ui/theme";
import { contextBridge, ipcRenderer } from "electron";

import type { LoungeMusicApi } from "../shared/api";

const api: LoungeMusicApi = createPreloadApi(ipcRenderer, loungeChannels, {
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
        "[lounge-music] overlay theme state rejected",
        failure.code,
        failure.message
      );
    }
  );
} catch {
  // The panel still renders with the built-in theme.
}

contextBridge.exposeInMainWorld("lounge", api);
