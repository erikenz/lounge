/**
 * Typed contract for the `window.lounge` API exposed by the preload bridge.
 *
 * Stage 1 deliberately exposes no members: an empty, frozen object. The real
 * typed IPC surface (main-process commands, playback state, ...) lands in stage
 * 2, and only ever through this interface — never a raw `ipcRenderer`.
 */
export type LoungeMusicApi = Readonly<Record<string, never>>;
