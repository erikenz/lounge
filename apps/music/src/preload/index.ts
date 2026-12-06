import { contextBridge } from "electron";

import type { LoungeMusicApi } from "../shared/api";

/**
 * Sandbox-compatible preload: `contextBridge` only, no Node builtins, no
 * `ipcRenderer`. Anything the page may call must be whitelisted on
 * {@link LoungeMusicApi}; the typed IPC bridge arrives in stage 2.
 */
const loungeApi: LoungeMusicApi = Object.freeze({});

contextBridge.exposeInMainWorld("lounge", loungeApi);
