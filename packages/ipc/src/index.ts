/**
 * `@lounge/ipc` — the typed IPC bridge between the Lounge main process and the
 * renderer injected into YouTube Music.
 *
 * Layout:
 * - `schemas` holds the shared wire contract (zod), the one place a payload
 *   shape is defined.
 * - `channels` turns definitions into a frozen registry and owns the stage-2
 *   channel set.
 * - `main-bridge` wires a registry to `ipcMain`; `preload-api` builds the
 *   whitelisted renderer API.
 * - `errors` carries the structured rejection shapes both sides share.
 *
 * The package imports no Electron at any point: apps inject `ipcMain`,
 * `ipcRenderer` and `webContents`-shaped objects, so all of this is unit
 * testable without a browser process.
 */

export {
  defineChannels,
  loungeChannels,
  type ChannelDefinition,
  type ChannelRegistry,
  type InvocableChannelKeys,
  type IpcDirection,
  type LoungeChannelName,
  type LoungeChannels,
  type LoungeInvocableChannel,
  type LoungeSubscribableChannel,
  type PayloadOf,
  type RegistryOf,
  type ResponseOf,
  type SubscribableChannelKeys,
} from "./channels";

export {
  createFailure,
  formatIssues,
  IpcBridgeError,
  ipcFailureCodeSchema,
  ipcFailureSchema,
  ipcResultSchema,
  type IpcFailure,
  type IpcFailureCode,
  type IpcRejected,
  type IpcResult,
  type IpcSuccess,
} from "./errors";

export {
  createMainBridge,
  type HandlerResult,
  type InvokeHandler,
  type InvokeHandlers,
  type IpcInvokeEvent,
  type IpcInvokeListener,
  type IpcMainLike,
  type IpcSenderLike,
  type MainBridge,
  type NoHandlerResult,
} from "./main-bridge";

export {
  createPreloadApi,
  type IpcRendererLike,
  type IpcRendererListener,
  type PreloadApi,
  type PreloadApiOptions,
  type Unsubscribe,
} from "./preload-api";

export {
  appCommandSchema,
  appStateSchema,
  lyricsSchema,
  playabilitySchema,
  playbackCommandSchema,
  playbackSchema,
  pluginCommandResponseSchema,
  pluginCommandSchema,
  pluginConfigWriteSchema,
  pluginStateEntrySchema,
  pluginStateSchema,
  settingsCommandSchema,
  settingsDescriptorSchema,
  settingsDialogCommandSchema,
  settingsFieldSchema,
  SPEED_MAX,
  SPEED_MIN,
  stateSnapshotSchema,
  SUBSCRIBABLE_CHANNEL_NAMES,
  subscriptionCommandSchema,
  themeModePreferenceSchema,
  themeStateSchema,
  thumbnailSchema,
  trackSchema,
  transportActionSchema,
  transportCommandSchema,
  updateCommandSchema,
  updateReleaseSchema,
  updateStateSchema,
  updateStatusSchema,
  updateToastCommandSchema,
  videoEventSchema,
  videoHealthSchema,
  videoHookHealthSchema,
  type AppCommand,
  type AppState,
  type Lyrics,
  type Playability,
  type Playback,
  type PlaybackCommand,
  type PluginCommand,
  type PluginCommandResponse,
  type PluginConfigWrite,
  type PluginState,
  type PluginStateEntry,
  type SettingsCommand,
  type SettingsDescriptor,
  type SettingsDialogCommand,
  type SettingsField,
  type StateSnapshot,
  type SubscriptionCommand,
  type ThemeModePreference,
  type ThemeState,
  type Thumbnail,
  type Track,
  type TransportAction,
  type TransportCommand,
  type UpdateCommand,
  type UpdateRelease,
  type UpdateState,
  type UpdateStatus,
  type UpdateToastCommand,
  type VideoEvent,
  type VideoHealth,
  type VideoHookHealth,
} from "./schemas";
