import type { PreloadApi } from "@lounge/ipc";

import type { watchChannels } from "./channels";

/**
 * Typed contract for the `window.lounge` API exposed by the preload bridge.
 *
 * The surface is exactly what `createPreloadApi` builds from the frozen watch
 * channel registry: the channel whitelist plus `invoke` and `subscribe`. No
 * raw `ipcRenderer`, no arbitrary channel names, no Node builtins reach the
 * page.
 */
export type LoungeWatchApi = PreloadApi<typeof watchChannels>;

declare global {
  interface Window {
    /** Injected by the preload; absent only if the bridge failed to load. */
    readonly lounge?: LoungeWatchApi;
  }
}
