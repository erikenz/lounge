/**
 * The plugin contract (§3.6 of the spec).
 *
 * A plugin is a source-only ESM TypeScript package under `plugins/<group>/<id>` whose
 * default export is a `PluginDefinition`.
 *
 * Ownership rules, in one place:
 * - **Config**: `ctx.get` / `ctx.set` are the only legal way to read or write a
 *   plugin's config. Touching `configStore` directly from plugin code is a
 *   violation; the kit owns validation and persistence.
 * - **DOM**: a plugin renders only into the overlay window it owns through
 *   `ctx.overlay`. Playback state arrives through `ctx.stateStore`, which the
 *   integration layer fills from network traffic and `<video>` events. A plugin
 *   that also needs to touch the page declares {@link PluginCapabilities.dom};
 *   declaring labels it as page-injecting (and warns the user) but gates
 *   nothing.
 * - **Cleanup**: whatever a plugin attaches (timers, listeners, subscriptions)
 *   must be released when it is disabled. Return a disposer from `component`
 *   and let the kit close your overlays.
 */
import type { LoungeStore } from "@lounge/core";
import type { ConfigStore, JsonValue } from "@lounge/store";

import type { OverlayHandle, OverlayOptions } from "./overlay";
import type { PanelCommandHandler } from "./panel-command";

/**
 * Minimal structural schema shape: `{ success: true, data }` on success.
 *
 * Deliberately not zod: a plugin supplies its own `z.ZodType` and this package
 * stays dependency-free.
 */
export interface ConfigSchemaLike {
  safeParse: (value: unknown) => { success: boolean; data?: JsonValue };
}

/**
 * Editor-tab basic config schema for a plugin.
 *
 * `schema` is required, not optional: it is the only validator on the plugin
 * config boundary, so declaring a config block without one is a compile error
 * instead of a silently unvalidated slice (see `ctx.set` and
 * `parsePluginConfig`).
 */
export interface ComponentConfig {
  readonly schema: ConfigSchemaLike;
}

/**
 * One editable setting, rendered by the app's settings UI.
 *
 * `key` is the plugin-scoped config path a write goes to, i.e. exactly what the
 * plugin passes to `ctx.set(key, value)`. The descriptor is data only: plain
 * JSON, no runtime validator. The plugin's `config.schema` stays the only
 * validator; the descriptor tells a UI what to put on screen.
 */
export type SettingsField =
  | {
      key: string;
      label: string;
      type: "number";
      min?: number;
      max?: number;
      step?: number;
    }
  | { key: string; label: string; type: "boolean" }
  | { key: string; label: string; type: "string" }
  | {
      key: string;
      label: string;
      /** Render as a type-to-search combobox (for long option lists). */
      searchable?: boolean;
      type: "select";
      options: readonly { value: string; label: string }[];
    }
  | {
      key: string;
      label: string;
      type: "multi-select";
      options: readonly { value: string; label: string }[];
    };

/**
 * What a settings UI needs to render a plugin's editor: ordered fields.
 *
 * Serializable by construction (see {@link SettingsField}), so the app can hand
 * it across the process boundary without shipping code.
 */
export interface SettingsDescriptor {
  readonly fields: readonly SettingsField[];
}

/**
 * A descriptor as the app's read seam returns it: the fields, plus the honesty a
 * capability declaration buys.
 *
 * The two extra properties are DERIVED by `describeSettings`, never written by a
 * plugin: a plugin declaring `capabilities.dom` gets `injectsIntoPage` and the
 * standard warning appended here, so the settings dialog has one thing to render
 * and the warning text has one home. A plain plugin's descriptor comes back
 * unchanged, so nothing about today's plugins changes.
 */
export interface SettingsDescription extends SettingsDescriptor {
  /** True only for a plugin that declares DOM injection into the page. */
  readonly injectsIntoPage?: boolean;
  /** The standard injection warning; absent for a plain plugin. */
  readonly warning?: string;
}

export type PluginDisposer = () => void;

/**
 * What a plugin declares about itself beyond its id and name.
 *
 * A capability is a promise the user is told about, not a permission the host
 * enforces: declaring one changes the labelling in the settings dialog and the
 * docs, and code review is what keeps the declaration true. Absent means "none".
 *
 * One optional key per capability, so a new capability is one key here and one
 * entry in the kit's known-key list — no restructuring for the plugins that
 * declare nothing.
 */
export interface PluginCapabilities {
  /**
   * This plugin injects markup, styles or selectors into the YouTube page.
   *
   * The only capability so far, and the only one with a warning attached: an
   * injected plugin is more likely to break when YouTube changes its DOM. That
   * is a documented, accepted cost, not something the host can prevent.
   */
  readonly dom?: boolean;
}

/**
 * Main-process component logic.
 *
 * Runs once on enable. Returning a disposer is an extension to the §3.6
 * signature (`void` only there) so components have a cleanup channel; returning
 * nothing stays valid.
 */
// oxlint-disable typescript/no-invalid-void-type -- the `void` constituent is the contract: a component may return nothing, and an optional disposer is the one extension.
export type PluginComponent = (
  ctx: PluginContext
) => PluginDisposer | undefined | void;
// oxlint-enable typescript/no-invalid-void-type

/** Owns one OS overlay window; resolved once the plugin is fully enabled. */
export type PluginOverlaySetup = (ctx: PluginContext) => Promise<void>;

/**
 * Opens the plugin's panel because a user asked for it (extension beyond §3.6).
 *
 * {@link PluginDefinition.overlay} is the *startup* path and is gated by the
 * plugin's own config (`autoOpenPanel`, off by default): a panel that appears on
 * every launch sits on top of the page the app exists to show. This is the same
 * document opened on demand — from the app's context menu or settings dialog —
 * so it must not consult that config. Calling it while the panel is already open
 * is a no-op.
 */
export type PluginPanelOpener = (ctx: PluginContext) => void;

export interface PluginDefinition {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly component?: PluginComponent;
  readonly overlay?: PluginOverlaySetup;
  /**
   * Opens this plugin's panel on demand; absent when it owns no panel.
   *
   * The app lists this presence, not {@link PluginDefinition.overlay}: only a
   * plugin with an opener can actually be opened on demand.
   */
  readonly openPanel?: PluginPanelOpener;
  /**
   * Handles one command from this plugin's own panel; absent when it owns no
   * panel action of its own.
   *
   * The handler is part of the definition, not of an app-side table: the app
   * resolves it off the *registered* definition, so a panel's actions travel
   * with the plugin that owns them and cannot fall out of step with it. A plugin
   * that omits it still accepts the generic `set-config` action; anything else
   * is rejected with "accepts no panel action".
   */
  readonly handlePanelCommand?: PanelCommandHandler;
  readonly config?: ComponentConfig;
  /**
   * Editable settings for the app's settings UI (extension, data only).
   *
   * Optional: a plugin whose state lives in its own panel (channel-defaults) has
   * no scalar settings and omits it. Keys must be paths its `ctx.set` accepts.
   */
  readonly settings?: SettingsDescriptor;
  /**
   * Extension beyond §3.6: plugin ids that must be enabled first.
   *
   * Dependencies must be registered before the dependent (the registry fails
   * loudly otherwise) and are enabled automatically by the runtime.
   */
  readonly dependencies?: readonly string[];
  /**
   * What this plugin declares it does (extension beyond §3.6); absent = nothing.
   *
   * The kit validates the keys — an unknown capability is a registration error,
   * never a silently ignored one — and derives the settings warning from
   * {@link PluginCapabilities.dom}.
   */
  readonly capabilities?: PluginCapabilities;
}

/**
 * One transport action a plugin may ask the app to perform.
 *
 * The set is small on purpose: these four are what a player can do without the
 * app touching the page's UI.
 */
export type TransportAction = "play" | "pause" | "next" | "previous";

/**
 * Optional app-provided transport seam (extension beyond §3.6).
 *
 * The app owns the implementation — a command crosses the main bridge to the
 * music window, where the page's own media-session handlers perform it — and a
 * plugin only says which action it wants. `send` is fire-and-forget: there is no
 * answer, and an action the page has no handler for simply does nothing.
 */
export interface TransportSeam {
  send: (action: TransportAction) => void;
}

/**
 * Optional app-provided request-blocking seam (extension beyond §3.6).
 *
 * Implemented by the app with Electron's `session.webRequest`, so a plugin never
 * imports Electron and never sees a URL. `urlPattern` is an Electron URL-pattern
 * string, e.g. `"*://*.youtube.com/pagead/*"`; blocking is a set membership
 * operation, so blocking the same pattern twice is not an error and unblocking
 * an unknown pattern is a no-op.
 */
export interface RequestBlockSeam {
  block: (urlPattern: string) => void;
  unblock: (urlPattern: string) => void;
}

/**
 * Optional app-provided keyboard-shortcut seam (extension beyond §3.6).
 *
 * The app owns the implementation (Electron's `globalShortcut`, in practice), so
 * a plugin never imports Electron and never learns whether an accelerator even
 * exists on the current desktop. `accelerator` is an Electron accelerator string
 * such as `"MediaPlayPause"` or `"CommandOrControl+Alt+P"`.
 *
 * `register` replaces a handler the same plugin already put on that accelerator
 * and is a no-op otherwise; `unregister` releases it and is not an error for an
 * accelerator this plugin never registered. The app keeps the bookkeeping: a
 * plugin releasing an accelerator must not take another plugin's binding down.
 */
export interface KeyRegistrationSeam {
  register: (accelerator: string, handler: () => void) => void;
  unregister: (accelerator: string) => void;
}

/**
 * Optional app-provided playback-control seam (extension beyond §3.6).
 *
 * Both calls are fire-and-forget, like {@link TransportSeam.send}: the request
 * crosses the main bridge to the music window's `<video>` element, and there is
 * no answer. That is why a page-side refusal (picture-in-picture needs transient
 * user activation) is reported in the app log, not to the caller — a plugin must
 * not promise its panel more than it can observe.
 */
export interface PlaybackSeam {
  /** Sets the element's absolute playback rate; the app clamps it to 0.25..4. */
  setSpeed: (rate: number) => void;
  /** Asks the element for picture-in-picture. */
  enterPip: () => void;
  /**
   * Seeks the hooked video element to an absolute position in seconds.
   * Optional: hosts without a playback path may omit it.
   */
  seek?: (seconds: number) => void;
}

/**
 * Optional app-provided page-world script seam (extension beyond §3.6).
 *
 * `page` runs a script in the music window's page world (main world) through
 * `webContents.executeJavaScript`, and resolves once the page has run it. This is
 * the ONLY sanctioned way for a plugin to touch the page, and only for
 * user-facing interaction engines (e.g. a vim-mode key layer) — never for state
 * extraction: page state flows to the integration layer exclusively through the
 * CDP network layer and standard `<video>` events.
 *
 * The app targets the watch page only and never throws at the caller: a script
 * that fails to run, or a moment with no watch window at all, is reported in the
 * app log. A plugin therefore cannot treat a resolved promise as proof that its
 * script did anything — it observes the page's own answer, if any, the same way
 * the page does.
 *
 * On hosts that provide the Lounge page UI runtime (Lounge Watch), the page has
 * `window.loungeUi` installed before this script runs; plugin UI should build
 * its controls from those factories and styles instead of hand-rolling them.
 */
export interface PageInjectSeam {
  page: (script: string) => Promise<void>;
}

/**
 * Optional app-provided page-request/event seam (extension beyond §3.6).
 *
 * A page-world script is serialised source, so it cannot import a module; when
 * a plugin's page UI needs to ask its main-process component questions or hear
 * state pushes, this seam is that conversation. `handle` registers one method
 * under this plugin's id; the app dispatches `plugin-page-request` calls from
 * the watch page to it and validates the JSON response. `push` sends one
 * `plugin-page-event` to every watch page for this plugin. Both sides carry
 * JSON values only.
 *
 * Optional for the same reason as the other host seams: a bare kit host and
 * unit tests have no watch page to talk to, so a component must feature-detect
 * it and stay inert when it is absent.
 */
export type PageRequestHandler = (
  params: JsonValue | undefined
) => JsonValue | Promise<JsonValue>;

export interface PageBridgeSeam {
  /** Registers one method for this plugin; the returned function unregisters it. */
  readonly handle: (method: string, handler: PageRequestHandler) => () => void;
  /** Pushes one event to the watch page; fire-and-forget. */
  readonly push: (event: string, payload?: JsonValue) => void;
}

/** One cookie as the session jar holds it. */
export interface SessionCookie {
  readonly name: string;
  readonly value: string;
}

/**
 * Optional app-provided session-cookie seam (extension beyond §3.6).
 *
 * A plugin never imports Electron, so it cannot read the session jar itself.
 * `read` answers the cookies for one URL; the app supplies the session that
 * holds the signed-in page. Optional because a bare kit host has no session.
 */
export interface SessionCookiesSeam {
  readonly read: (url: string) => Promise<readonly SessionCookie[]>;
}

/**
 * One published web-extension release the app may download and load into a
 * session. A plugin supplies the spec; the host owns fetching, verification,
 * unpacking, shim patching and asking Chromium to load it.
 */
export interface WebExtensionSpec {
  readonly installName: string;
  readonly legacyNames?: readonly string[];
  readonly releaseUrl: string;
  readonly pinnedTag?: string;
  readonly sha256?: string;
  readonly assetName: string;
  readonly shim?: string;
  readonly shimVersion?: number;
  readonly userAgent?: string;
}

export type ExtensionInstallFailure = "download" | "hash" | "unpack";
export type ExtensionLoadFailure = ExtensionInstallFailure | "load";

export type WebExtensionLoadResult =
  | { readonly id: string; readonly ok: true }
  | { readonly failure: ExtensionLoadFailure; readonly ok: false };

/** Optional app-provided web-extension loader seam. */
export interface WebExtensionSeam {
  readonly load: (spec: WebExtensionSpec) => Promise<WebExtensionLoadResult>;
  readonly unload: (extensionId: string) => boolean;
  readonly reload: () => void;
}

export type DialogMessageType =
  | "error"
  | "info"
  | "none"
  | "question"
  | "warning";

/** Plain-data options for one native message dialog. */
export interface DialogMessageOptions {
  readonly title: string;
  readonly message: string;
  readonly detail?: string;
  readonly buttons: readonly string[];
  readonly defaultId?: number;
  readonly cancelId?: number;
  readonly type?: DialogMessageType;
  readonly noLink?: boolean;
}

/** Optional app-provided native-dialog seam. */
export interface DialogsSeam {
  readonly message: (options: DialogMessageOptions) => Promise<number>;
  readonly openExternal: (url: string) => Promise<void>;
}

/**
 * Optional app-provided desktop-notification seam (extension beyond §3.6).
 *
 * Electron's `Notification` is main-process only, so the app owns the
 * implementation and a plugin never imports Electron — nor does it learn whether
 * the desktop even has a notification daemon to show anything on. `show` is
 * fire-and-forget, like {@link TransportSeam.send}: an unsupported or failing
 * notification is reported in the app log, never thrown at the caller, so a
 * plugin cannot treat a resolved call as proof that a toast appeared.
 *
 * Both strings are shown verbatim: a plugin owns its wording, and this seam does
 * not add an app-level prefix.
 */
export interface NotifySeam {
  show: (title: string, body: string) => void;
}

/** What every plugin receives. */
export interface PluginContext {
  /** Read a plugin-scoped config value (`"theme"`, `"editor.fontSize"`). */
  get: (path: string) => JsonValue | undefined;
  /** Write a plugin-scoped config value; validated by the plugin's schema. */
  set: (path: string, value: unknown) => void;
  /**
   * Notified when this plugin's own `plugins.<id>` config slice changes, and
   * only then: another plugin's write, or a top-level one, stays silent.
   *
   * The listener re-reads with `ctx.get`, which is the only way to learn what
   * changed. Not called for the value already stored, and never called at
   * subscribe time. The returned function unsubscribes; a component must call
   * it (or wrap it in its disposer) when the plugin is disabled.
   */
  onConfigChange: (listener: () => void) => () => void;
  /** Open an OS overlay window owned by this plugin. */
  overlay: (name: string, options: OverlayOptions) => OverlayHandle;
  readonly stateStore: LoungeStore;
  readonly configStore: ConfigStore;
  /**
   * Transport seam, when the host app provides one.
   *
   * Optional by contract: a component must work without it (skip its transport
   * button, log once, whatever it prefers) because a bare `@lounge/plugin-kit`
   * host — and every unit test — builds contexts with no transport.
   */
  readonly transport?: TransportSeam;
  /**
   * Request-blocking seam, when the host app provides one.
   *
   * Optional for the same reason as {@link PluginContext.transport}: a plugin
   * must degrade gracefully when its context has no web-request filter.
   */
  readonly requests?: RequestBlockSeam;
  /**
   * Keyboard-shortcut seam, when the host app provides one.
   *
   * Optional for the same reason as {@link PluginContext.transport}: a bare kit
   * host has no registry of global accelerators, so a component must skip its
   * bindings (and say so in its panel) instead of assuming one.
   */
  readonly keys?: KeyRegistrationSeam;
  /**
   * Playback-control seam, when the host app provides one.
   *
   * Optional for the same reason: a context built in a test or by a bare kit host
   * has no music window to send a `playback-command` to.
   */
  readonly playback?: PlaybackSeam;
  /**
   * Page-world script seam, when the host app provides one.
   *
   * Optional for the same reason as {@link PluginContext.transport}: a bare kit
   * host has no music window to execute a script in, so an interaction engine
   * must degrade (install nothing, say so) instead of assuming one.
   */
  readonly inject?: PageInjectSeam;
  /**
   * Desktop-notification seam, when the host app provides one.
   *
   * Optional for the same reason as {@link PluginContext.transport}: a bare kit
   * host — and every unit test that does not build one — has no OS notification
   * service, so a component must feature-detect it and stay quiet instead of
   * assuming toasts are available.
   */
  readonly notify?: NotifySeam;
  /**
   * Page-request/event seam, when the host app provides one.
   *
   * Optional for the same reason as the other seams: a page script needs a
   * window to run in, and a bare kit host has none.
   */
  readonly pageBridge?: PageBridgeSeam;
  /**
   * Session-cookie seam, when the host app provides one.
   *
   * Optional for the same reason: reading the signed-in jar is the app's job.
   */
  readonly cookies?: SessionCookiesSeam;
  /** Web-extension loader seam, when the host app provides one. */
  readonly extensions?: WebExtensionSeam;
  /** Native-dialog seam, when the host app provides one. */
  readonly dialogs?: DialogsSeam;
  /** Ask the host runtime to disable this plugin, when it allows that. */
  readonly disableSelf?: () => void;
}
