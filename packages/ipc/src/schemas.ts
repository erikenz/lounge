import { z } from "zod";

/**
 * Shared wire contract for the Lounge IPC bridge.
 *
 * These schemas are the single source of truth for what may cross the process
 * boundary: `packages/core` conforms its state snapshot to
 * {@link stateSnapshotSchema} rather than redefining it, so main, preload and
 * the injected renderer script all validate against the same shape.
 *
 * Objects are strict on purpose. A field the contract does not know about is a
 * schema mismatch, and a mismatch must surface as a structured rejection
 * instead of being silently stripped on its way across.
 */

/** A non-negative, finite timestamp in seconds. */
const secondsSchema = z.number().nonnegative();

/** A 0..1 audio level, as reported by `HTMLMediaElement.volume`. */
const levelSchema = z.number().min(0).max(1);

/**
 * Standard `HTMLVideoElement` events the injected renderer script reports.
 *
 * Fields a browser cannot always supply are optional: `duration` is `NaN` for
 * live streams, and `volume` only exists once the element is hooked.
 */
export const videoEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ currentTime: secondsSchema, type: z.literal("play") }),
  z.strictObject({ currentTime: secondsSchema, type: z.literal("pause") }),
  z.strictObject({
    currentTime: secondsSchema,
    duration: secondsSchema.optional(),
    type: z.literal("timeupdate"),
  }),
  z.strictObject({
    type: z.literal("volumechange"),
    volume: levelSchema.optional(),
  }),
  z.strictObject({ currentTime: secondsSchema, type: z.literal("seeked") }),
  z.strictObject({
    duration: secondsSchema.optional(),
    type: z.literal("loadedmetadata"),
    videoId: z.string().min(1).optional(),
  }),
  z.strictObject({ type: z.literal("freshStart") }),
]);

export type VideoEvent = z.infer<typeof videoEventSchema>;

/** Whether the renderer script is attached to a video element, and why not. */
export const videoHealthSchema = z.strictObject({
  hooked: z.boolean(),
  reason: z.string().optional(),
});

export type VideoHealth = z.infer<typeof videoHealthSchema>;

export const thumbnailSchema = z.strictObject({
  height: z.int().nonnegative(),
  url: z.url(),
  width: z.int().nonnegative(),
});

export type Thumbnail = z.infer<typeof thumbnailSchema>;

export const trackSchema = z.strictObject({
  author: z.string(),
  lengthSeconds: secondsSchema,
  thumbnails: z.array(thumbnailSchema),
  title: z.string(),
  videoId: z.string().min(1),
});

export type Track = z.infer<typeof trackSchema>;

/**
 * Why the current track can or cannot be played, mirroring YouTube's
 * `playabilityStatus`: `reason` is null when there is nothing to report.
 */
export const playabilitySchema = z.strictObject({
  reason: z.string().nullable(),
  status: z.string(),
});

export type Playability = z.infer<typeof playabilitySchema>;

/** Playback position of the hooked video element. */
export const playbackSchema = z.strictObject({
  currentTime: secondsSchema,
  duration: secondsSchema,
  paused: z.boolean(),
  volume: levelSchema,
});

export type Playback = z.infer<typeof playbackSchema>;

/**
 * Playback rates `HTMLMediaElement.playbackRate` accepts: the element clamps
 * outside this range on its own, so the wire refuses it instead.
 */
export const SPEED_MIN = 0.25;
export const SPEED_MAX = 4;

/**
 * A transport command the main process pushes at the renderer's `<video>`
 * element.
 *
 * Every member carries absolute values (`volume` is the element's own 0..1
 * level, `rate` an absolute playback rate, `seconds` a position from the
 * start), so the renderer needs no extra state to apply one. `pip` asks for
 * picture-in-picture, which only the element itself can request. `next` /
 * `previous` are served by the media-session passthrough in the preload hook,
 * never by driving YouTube's UI: the element has no such controls and this app
 * does not scrape the page.
 */
export const playbackCommandSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("volume"), value: levelSchema }),
  z.strictObject({ seconds: secondsSchema, type: z.literal("seek") }),
  z.strictObject({
    rate: z.number().min(SPEED_MIN).max(SPEED_MAX),
    type: z.literal("speed"),
  }),
  z.strictObject({ type: z.literal("pip") }),
  z.strictObject({ type: z.literal("next") }),
  z.strictObject({ type: z.literal("previous") }),
]);

export type PlaybackCommand = z.infer<typeof playbackCommandSchema>;

/**
 * The media-session actions the app treats as transport.
 *
 * Deliberately smaller than the `MediaSession` action list: these four are the
 * ones a player both exposes (play/pause) and can move through (next/previous)
 * without the app touching the page's UI.
 */
export const transportActionSchema = z.enum([
  "play",
  "pause",
  "next",
  "previous",
]);

export type TransportAction = z.infer<typeof transportActionSchema>;

/**
 * A transport command from the main process, carried on its own channel.
 *
 * Kept separate from {@link playbackCommandSchema} because it is not applied to
 * the `<video>` element: the preload hands it to the media-session handler the
 * page registered for that action, so the page performs the move itself.
 */
export const transportCommandSchema = z.strictObject({
  action: transportActionSchema,
});

export type TransportCommand = z.infer<typeof transportCommandSchema>;

/**
 * One command a plugin's overlay panel sends to the main process.
 *
 * The wire contract is deliberately generic: `action` and `value` mean nothing
 * to the bridge, and `pluginId` is not resolved here. Which plugin ids exist,
 * which actions they accept and what their values may be is decided in main by
 * the plugin registry and each plugin's own config schema. The bridge only
 * guarantees the envelope: two non-empty strings and an optional JSON value.
 */
export const pluginCommandSchema = z.strictObject({
  action: z.string().min(1),
  pluginId: z.string().min(1),
  value: z.json().optional(),
});

export type PluginCommand = z.infer<typeof pluginCommandSchema>;

/**
 * The JSON value a plugin command handler may return to its panel.
 *
 * Optional: most panel actions are fire-and-forget writes and return nothing;
 * a panel that asks a question (session view, playlist lookup) receives the
 * handler's JSON answer through the bridge envelope. `undefined` is accepted so
 * existing handlers that return nothing stay valid.
 */
export const pluginCommandResponseSchema = z.json().optional();

export type PluginCommandResponse = z.infer<typeof pluginCommandResponseSchema>;

/**
 * The value of a `set-config` plugin command: one dotted config path and the
 * JSON value to write there.
 *
 * Main uses this shape for the generic config-write path; the plugin's own
 * schema then validates the merged config. It lives here so the shape is
 * defined once, next to the channel that carries it.
 */
export const pluginConfigWriteSchema = z.strictObject({
  path: z.string().min(1),
  value: z.json(),
});

export type PluginConfigWrite = z.infer<typeof pluginConfigWriteSchema>;

/**
 * One editable setting a plugin exposes to the settings dialog.
 *
 * Mirrors the kit's `SettingsField` union: `key` is the plugin-scoped config path
 * a write goes to, and the rest is purely what a form control needs. The
 * descriptor carries no value — a stored value rides on the entry beside it and
 * is only what the control starts as — so a settings write always goes through
 * the plugin's own config schema rather than round-tripping through this window.
 */
const numberSettingsFieldSchema = z.strictObject({
  key: z.string().min(1),
  label: z.string().min(1),
  max: z.number().optional(),
  min: z.number().optional(),
  step: z.number().positive().optional(),
  type: z.literal("number"),
});

const booleanSettingsFieldSchema = z.strictObject({
  key: z.string().min(1),
  label: z.string().min(1),
  type: z.literal("boolean"),
});

const stringSettingsFieldSchema = z.strictObject({
  key: z.string().min(1),
  label: z.string().min(1),
  type: z.literal("string"),
});

const selectSettingsFieldSchema = z.strictObject({
  key: z.string().min(1),
  label: z.string().min(1),
  options: z
    .array(
      z.strictObject({
        label: z.string().min(1),
        value: z.string().min(1),
      })
    )
    .min(1),
  /** Render the select as a type-to-search combobox (long option lists). */
  searchable: z.boolean().optional(),
  type: z.literal("select"),
});

const multiSelectSettingsFieldSchema = z.strictObject({
  key: z.string().min(1),
  label: z.string().min(1),
  options: z
    .array(
      z.strictObject({
        label: z.string().min(1),
        value: z.string().min(1),
      })
    )
    .min(1),
  type: z.literal("multi-select"),
});

export const settingsFieldSchema = z.discriminatedUnion("type", [
  numberSettingsFieldSchema,
  booleanSettingsFieldSchema,
  stringSettingsFieldSchema,
  selectSettingsFieldSchema,
  multiSelectSettingsFieldSchema,
]);

export type SettingsField = z.infer<typeof settingsFieldSchema>;

/** A plugin's ordered settings fields, as its descriptor declares them. */
export const settingsDescriptorSchema = z.strictObject({
  fields: z.array(settingsFieldSchema),
});

export type SettingsDescriptor = z.infer<typeof settingsDescriptorSchema>;

/**
 * One plugin as the settings dialog sees it: identity, state, editor shape, and
 * the values of each field it can edit.
 */
export const pluginStateEntrySchema = z.strictObject({
  /**
   * Field key (the plugin-scoped config path) to the default the plugin's own
   * config schema computes for it. Absent when the schema gives no default (or
   * the plugin has no settings), and a key is left out when that field has no
   * schema default, so the dialog can fall back to stored ?? default without
   * inventing values.
   */
  defaults: z.record(z.string(), z.json()).optional(),
  description: z.string().optional(),
  enabled: z.boolean(),
  /**
   * Why this plugin failed to start despite the persisted enable list still
   * naming it. Absent when startup succeeded (or was never attempted).
   */
  failedToStart: z.string().min(1).optional(),
  /**
   * Whether the plugin owns an on-demand panel (`definition.openPanel`).
   * Absent for a plugin with no panel, so the card offers "Open panel" only for
   * a plugin that actually has one to open.
   */
  hasPanel: z.boolean().optional(),
  id: z.string().min(1),
  name: z.string().min(1),
  settings: settingsDescriptorSchema.optional(),
  /**
   * Field key (the plugin-scoped config path) to its currently stored value.
   * Absent for a plugin with no stored config, and a key is left out when
   * nothing is stored there, so the control falls back to its schema default.
   */
  values: z.record(z.string(), z.json()).optional(),
  /**
   * The standard warning for a plugin that declares DOM injection into the page.
   * Absent for a plain plugin, so "present" is the one signal the window needs:
   * it renders the warning and asks for confirmation before enabling.
   */
  warning: z.string().min(1).optional(),
});

export type PluginStateEntry = z.infer<typeof pluginStateEntrySchema>;

/**
 * The full plugin-state snapshot pushed to the music page's settings dialog.
 *
 * Like `state-snapshot` it carries the whole picture rather than a delta, so a
 * dialog that opens late converges on the first message it receives. Only the
 * music page subscribes; no other document sees it.
 */
export const pluginStateSchema = z.strictObject({
  plugins: z.array(pluginStateEntrySchema),
});

export type PluginState = z.infer<typeof pluginStateSchema>;

/**
 * One command the in-page settings dialog sends to the main process.
 *
 * `enable` / `disable` are runtime operations the kit owns; `set-config` writes
 * one plugin-scoped config path through that plugin's own `ctx.set`, so the
 * plugin's config schema stays the only validator; `reset-config` writes every
 * settings field back to its schema default; `open-panel` asks main to open a
 * plugin's panel window (main still checks that the plugin owns one and is
 * enabled). `path` and `value` are only meaningful for `set-config` and are
 * validated there, not here: the bridge guarantees the envelope, main
 * guarantees the write.
 */
export const settingsCommandSchema = z.strictObject({
  action: z.enum([
    "enable",
    "disable",
    "open-panel",
    "reset-config",
    "set-config",
  ]),
  /**
   * Set by a window that spent its warning click on `enable`.
   *
   * Only the sending side knows whether the user was shown the DOM-injection
   * warning, so the confirmation has to travel as a statement of the sender;
   * main still decides what an unconfirmed enable costs (`settings-commands`).
   * Omitted by every other action, and by a plain plugin's enable.
   */
  confirmedWarning: z.boolean().optional(),
  path: z.string().min(1).optional(),
  pluginId: z.string().min(1),
  value: z.json().optional(),
});

export type SettingsCommand = z.infer<typeof settingsCommandSchema>;

/** Lyrics either arrive time-synced or as one static block of text. */
export const lyricsSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("timed"),
    lines: z.array(
      z.strictObject({
        startTimeMs: z.int().nonnegative(),
        text: z.string(),
      })
    ),
  }),
  z.strictObject({ kind: z.literal("static"), text: z.string() }),
]);

export type Lyrics = z.infer<typeof lyricsSchema>;

/** Liveness of the renderer hook; `lastEventAt` is epoch milliseconds. */
export const videoHookHealthSchema = z.strictObject({
  hooked: z.boolean(),
  lastEventAt: z.int().nonnegative().nullable(),
});

export type VideoHookHealth = z.infer<typeof videoHookHealthSchema>;

/**
 * The full state snapshot the main process pushes to the renderer.
 *
 * `track`, `playability` and `lyrics` are nullable because "nothing playing",
 * "nothing to report" and "no lyrics" are ordinary states, not missing data.
 */
export const stateSnapshotSchema = z.strictObject({
  lyrics: lyricsSchema.nullable(),
  playability: playabilitySchema.nullable(),
  playback: playbackSchema,
  queue: z.array(trackSchema),
  track: trackSchema.nullable(),
  videoHookHealth: videoHookHealthSchema,
});

export type StateSnapshot = z.infer<typeof stateSnapshotSchema>;

/**
 * The command main pushes to open the in-page settings dialog.
 *
 * Whether the dialog is on screen is page state owned by the preload; main only
 * says when to open it (app menu, Ctrl+, or `LOUNGE_SETTINGS`). There is no
 * close command: closing is a local interaction with the dialog's close button
 * or Esc.
 */
export const settingsDialogCommandSchema = z.strictObject({
  action: z.literal("open"),
});

export type SettingsDialogCommand = z.infer<typeof settingsDialogCommandSchema>;

/** Where the update flow currently is, as the settings card and toast see it. */
export const updateStatusSchema = z.enum([
  "idle",
  "checking",
  "up-to-date",
  "available",
  "downloading",
  "installing",
  "error",
]);

export type UpdateStatus = z.infer<typeof updateStatusSchema>;

/**
 * The release the updater found or is installing.
 *
 * `changelogUrl` is composed in main, never in a renderer: the window that shows
 * the link receives the exact URL it is allowed to ask the OS to open, so a bug
 * there cannot turn into an arbitrary link.
 */
export const updateReleaseSchema = z.strictObject({
  changelogUrl: z.url(),
  version: z.string().min(1),
});

export type UpdateRelease = z.infer<typeof updateReleaseSchema>;

/**
 * The update picture the in-page settings dialog and update toast render.
 *
 * One channel for both: the settings card shows the installed version, the
 * manual check action and the releases link, while the toast announces a found
 * update and carries the download-and-install action. `release` is null until a
 * check finds a newer version, and `error` is only set for the last failure.
 */
export const updateStateSchema = z.strictObject({
  canUpdate: z.boolean(),
  checkOnStart: z.boolean(),
  currentVersion: z.string().min(1),
  error: z.string().min(1).nullable(),
  progressPercent: z.number().min(0).max(100).nullable(),
  release: updateReleaseSchema.nullable(),
  releasesUrl: z.url(),
  status: updateStatusSchema,
});

export type UpdateState = z.infer<typeof updateStateSchema>;

/**
 * One action the in-page settings dialog sends about updates.
 *
 * The dialog owns the persisted toggle, the manual check, the download-and-
 * install action and the releases link; the toast's two actions live on their
 * own channel ({@link updateToastCommandSchema}). Both are trusted to the music
 * origin now that the dialog and toast both render in the music page.
 */
export const updateCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("set-check-on-start"),
    value: z.boolean(),
  }),
  z.strictObject({ action: z.literal("check") }),
  z.strictObject({ action: z.literal("install") }),
  z.strictObject({ action: z.literal("open-releases") }),
]);

export type UpdateCommand = z.infer<typeof updateCommandSchema>;

/**
 * One action the in-page update toast sends.
 *
 * `install` starts the download, install and restart flow and `changelog` opens
 * the found release's notes; dismissing the toast is pure page state and never
 * reaches main. No field carries a URL: the links are main's to compose
 * (`release-links.ts`), so a page cannot ask the OS to open an arbitrary one.
 */
export const updateToastCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("install") }),
  z.strictObject({ action: z.literal("changelog") }),
]);

export type UpdateToastCommand = z.infer<typeof updateToastCommandSchema>;

/** Colour-scheme preference exposed by the settings dialog. */
export const themeModePreferenceSchema = z.enum(["system", "dark", "light"]);

export type ThemeModePreference = z.infer<typeof themeModePreferenceSchema>;

/**
 * App-level preferences the in-page settings dialog renders.
 *
 * The menu-bar toggle and appearance choices are not part of the update
 * picture, so they travel on their own state rather than widening
 * `update-state`.
 */
export const appStateSchema = z.strictObject({
  customTheme: z.boolean(),
  isMac: z.boolean(),
  menuAutoHide: z.boolean(),
  resumeOnStart: z.boolean(),
  themeMode: themeModePreferenceSchema,
});

export type AppState = z.infer<typeof appStateSchema>;

/**
 * The app-level theme variables pushed to every window.
 *
 * `variables` carries only `--lounge-theme-*` custom properties: the document
 * root receives them, so page widgets, shadow-root dialogs and `data:` overlay
 * panels all follow one theme without knowing where it came from. Defaults are
 * an empty map (the stylesheet's YouTube-flavoured built-in look).
 */
export const themeStateSchema = z.strictObject({
  mode: z.enum(["dark", "light"]),
  source: z.enum(["default", "file"]),
  variables: z.record(
    z.string().regex(/^--lounge-theme-[a-z0-9-]+$/u),
    z.string().min(1).max(200)
  ),
});

export type ThemeState = z.infer<typeof themeStateSchema>;

/**
 * One action the in-page settings dialog sends about app-level preferences.
 *
 * Only the dialog's General and Appearance sections may send these; main
 * validates and persists the value.
 */
export const appCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("set-menu-auto-hide"),
    value: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("set-resume-on-start"),
    value: z.boolean(),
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

export type AppCommand = z.infer<typeof appCommandSchema>;

/**
 * Every `main->renderer` channel a renderer may hold a subscription on.
 *
 * Kept as a literal list rather than derived from the registry so the schema
 * stays dependency-free; a channel added to the registry without joining this
 * list simply cannot be subscription-targeted, which fails safe (no delivery
 * narrowing) instead of widening anything.
 */
export const SUBSCRIBABLE_CHANNEL_NAMES = [
  "state-snapshot",
  "playback-command",
  "transport-command",
  "plugin-state",
  "settings-dialog",
  "update-state",
  "app-state",
  "theme-state",
] as const;

/**
 * One subscription registration the preload bridge reports to main.
 *
 * `subscribe` fires when a renderer registers a listener on a pushed channel;
 * `unsubscribe` fires when its disposal runs. Main uses the records to aim
 * `state-snapshot` at the windows that actually listen — a record can only
 * narrow delivery among already-trusted windows, never create a target.
 */
export const subscriptionCommandSchema = z.strictObject({
  action: z.enum(["subscribe", "unsubscribe"]),
  channel: z.enum(SUBSCRIBABLE_CHANNEL_NAMES),
});

export type SubscriptionCommand = z.infer<typeof subscriptionCommandSchema>;
