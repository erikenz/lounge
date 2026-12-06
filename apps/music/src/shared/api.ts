import type { loungeChannels, PreloadApi } from "@lounge/ipc";

/**
 * Typed contract for the `window.lounge` API exposed by the preload bridge.
 *
 * The surface is exactly what `createPreloadApi` builds from the frozen channel
 * registry: the channel whitelist plus `invoke` (renderer->main) and `subscribe`
 * (main->renderer). No raw `ipcRenderer`, no arbitrary channel names, no
 * Node builtins ever reach the page. The debug overlay is a local page and reads
 * the same contract.
 */
export type LoungeMusicApi = PreloadApi<typeof loungeChannels>;

declare global {
  interface Window {
    /** Injected by the preload; absent only if the bridge failed to load. */
    readonly lounge?: LoungeMusicApi;
  }
}
