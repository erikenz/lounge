/**
 * The watch app's IPC channel registry.
 *
 * Same frozen-envelope bridge primitives as `@lounge/ipc`, with the channel set
 * the watch app actually serves: video state and playback control from the
 * page, plugin settings and overlays, the app-level preferences the in-page
 * settings dialog edits (including the UI language), and the shared update
 * flow.
 */
import {
  defineChannels,
  playbackCommandSchema,
  pluginCommandResponseSchema,
  pluginCommandSchema,
  pluginStateSchema,
  settingsCommandSchema,
  settingsDialogCommandSchema,
  stateSnapshotSchema,
  themeModePreferenceSchema,
  themeStateSchema,
  transportCommandSchema,
  updateCommandSchema,
  updateStateSchema,
  updateToastCommandSchema,
  videoEventSchema,
  videoHealthSchema,
} from "@lounge/ipc";
import { z } from "zod";

export const WATCH_LANGUAGES = ["en", "es"] as const;

export const watchLanguageSchema = z.enum(WATCH_LANGUAGES);

export type WatchLanguage = z.infer<typeof watchLanguageSchema>;

/** The state the settings dialog and preload render for app-level choices. */
export const watchAppStateSchema = z.strictObject({
  customTheme: z.boolean(),
  isMac: z.boolean(),
  language: watchLanguageSchema,
  menuAutoHide: z.boolean(),
  resumeOnStart: z.boolean(),
  themeMode: themeModePreferenceSchema,
});

export type WatchAppState = z.infer<typeof watchAppStateSchema>;

/** One action the in-page dialog sends about app-level preferences. */
export const watchAppCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("set-menu-auto-hide"),
    value: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("set-resume-on-start"),
    value: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("set-language"),
    value: watchLanguageSchema,
  }),
  z.strictObject({
    action: z.literal("set-custom-theme"),
    value: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("set-theme-mode"),
    value: themeModePreferenceSchema,
  }),
]);

export type WatchAppCommand = z.infer<typeof watchAppCommandSchema>;

/**
 * Generic page-plugin bridge: page-world scripts ask their main-process plugin
 * component questions through one request channel and receive one event push.
 * The plugin owns the meaning of `method`/`event`; the app owns transport,
 * sender trust and wire JSON validation.
 */
export const pluginPageRequestSchema = z.strictObject({
  method: z.string().min(1),
  params: z.json().optional(),
  pluginId: z.string().min(1),
});

export type PluginPageRequest = z.infer<typeof pluginPageRequestSchema>;

export const pluginPageResponseSchema = z.json();

export const pluginPageEventSchema = z.strictObject({
  event: z.string().min(1),
  payload: z.json().optional(),
  pluginId: z.string().min(1),
});

export type PluginPageEvent = z.infer<typeof pluginPageEventSchema>;

/** Channels a renderer may hold a subscription on. */
export const WATCH_SUBSCRIBABLE_CHANNELS = [
  "state-snapshot",
  "playback-command",
  "transport-command",
  "plugin-state",
  "settings-dialog",
  "update-state",
  "app-state",
  "theme-state",
  "plugin-page-event",
] as const;

export const watchSubscriptionCommandSchema = z.strictObject({
  action: z.enum(["subscribe", "unsubscribe"]),
  channel: z.enum(WATCH_SUBSCRIBABLE_CHANNELS),
});

export type WatchSubscriptionCommand = z.infer<
  typeof watchSubscriptionCommandSchema
>;

export const watchChannels = defineChannels([
  {
    channel: "video-event",
    direction: "renderer->main",
    payload: videoEventSchema,
  },
  {
    channel: "video-health",
    direction: "renderer->main",
    payload: videoHealthSchema,
  },
  {
    channel: "state-snapshot",
    direction: "main->renderer",
    payload: stateSnapshotSchema,
  },
  {
    channel: "playback-command",
    direction: "main->renderer",
    payload: playbackCommandSchema,
  },
  {
    channel: "transport-command",
    direction: "main->renderer",
    payload: transportCommandSchema,
  },
  {
    channel: "plugin-command",
    direction: "renderer->main",
    payload: pluginCommandSchema,
    response: pluginCommandResponseSchema,
  },
  {
    channel: "settings-command",
    direction: "renderer->main",
    payload: settingsCommandSchema,
  },
  {
    channel: "settings-dialog",
    direction: "main->renderer",
    payload: settingsDialogCommandSchema,
  },
  {
    channel: "plugin-state",
    direction: "main->renderer",
    payload: pluginStateSchema,
  },
  {
    channel: "update-state",
    direction: "main->renderer",
    payload: updateStateSchema,
  },
  {
    channel: "update-command",
    direction: "renderer->main",
    payload: updateCommandSchema,
  },
  {
    channel: "update-toast-command",
    direction: "renderer->main",
    payload: updateToastCommandSchema,
  },
  {
    channel: "app-state",
    direction: "main->renderer",
    payload: watchAppStateSchema,
  },
  {
    channel: "app-command",
    direction: "renderer->main",
    payload: watchAppCommandSchema,
  },
  {
    channel: "theme-state",
    direction: "main->renderer",
    payload: themeStateSchema,
  },
  {
    channel: "subscription-command",
    direction: "renderer->main",
    payload: watchSubscriptionCommandSchema,
  },
  {
    channel: "plugin-page-request",
    direction: "renderer->main",
    payload: pluginPageRequestSchema,
    response: pluginPageResponseSchema,
  },
  {
    channel: "plugin-page-event",
    direction: "main->renderer",
    payload: pluginPageEventSchema,
  },
]);

export type WatchChannels = typeof watchChannels;

export type WatchChannelName = keyof WatchChannels;
