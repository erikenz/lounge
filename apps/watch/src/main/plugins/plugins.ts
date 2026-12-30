/**
 * Plugin runtime wiring — the app's only plugin concern.
 *
 * The kit owns the contract, the registry, the runtime and the overlay policy.
 * This module supplies the two things only the app has: a real Electron window
 * factory for overlays, and the real stores (`configStore`, `core.store`) a
 * plugin context is built from.
 *
 * Registration is one list in one place: the first-party plugins, in
 * registration (dependency) order.
 *
 * Volume lives in `volume-loop.ts`: one store subscription owns forwarding,
 * persistence, restore and echo suppression. It is attached here because the
 * plugin-side volume writes need its forward seam — a plugin writes
 * `state.playback.volume`, and the loop is what delivers it to the page's
 * `<video>` element.
 *
 * Panels talk back through this module as well: an overlay panel sends
 * `plugin-command` over the bridge, {@link dispatchPanelCommand} resolves the
 * plugin (registered *and* enabled), and hands the action to that plugin's own
 * `handlePanelCommand`. The plugin performs its normal writes against its real
 * context, so a panel cannot invent a second data path.
 *
 * The settings dialog uses the same seams for its two needs: a command that
 * enables/disables a plugin, writes one config path or resets a plugin's
 * settings to schema defaults (`dispatchSettingsCommand`), and the registry
 * snapshot it renders (`pluginState`).
 */

import { isRecord } from "@lounge/core";
import type { LoungeStore } from "@lounge/core";
import type {
  MainBridge,
  PluginCommand,
  PluginCommandResponse,
  PluginState,
  SettingsCommand,
} from "@lounge/ipc";
import debloat from "@lounge/plugin-debloat";
import dimViewed from "@lounge/plugin-dim-viewed";
import disableAutoplay from "@lounge/plugin-disable-autoplay";
import gestures from "@lounge/plugin-gestures";
import {
  createOverlayWindowFactory,
  createPluginContext,
  createPluginRegistry,
  createPluginRuntime,
  ENABLED_PLUGINS_CONFIG_ID,
  readEnabledPluginIds,
} from "@lounge/plugin-kit";
import type {
  DialogsSeam,
  OverlayGeometryStore,
  OverlayWindowLike,
  OverlayWindowOptions,
  PluginContext,
  PluginDefinition,
  PluginRuntime,
  SessionCookie,
  WebExtensionSeam,
} from "@lounge/plugin-kit";
import shortcuts from "@lounge/plugin-shortcuts";
import sponsorblock from "@lounge/plugin-sponsorblock";
import together from "@lounge/plugin-together";
import watchLater from "@lounge/plugin-watch-later";
import { attachVolumeLoop } from "@lounge/shell/volume-loop";
import { clampWindowOptionsToWorkArea } from "@lounge/shell/window-bounds";
import { toJsonValue } from "@lounge/store";
import type { ConfigStore, JsonValue } from "@lounge/store";
import { BrowserWindow, globalShortcut, screen } from "electron";
import type { BrowserWindowConstructorOptions } from "electron";

import type {
  PluginPageEvent,
  PluginPageRequest,
  WatchChannels,
} from "../../shared/channels";
import { sandboxedWebPreferences } from "../app/app-window";
import { createPageBridgeHost } from "./page-bridge";
import { createPageInjectHost } from "./page-inject";
import type { PageUiTargetPreparer } from "./page-inject";
import { dispatchPanelCommand as applyPanelCommand } from "./panel-commands";
import type { PanelCommandTargets } from "./panel-commands";
import { buildPluginState } from "./plugin-state";
import {
  createKeyboardShortcutHost,
  createNotifySeam,
  createPlaybackSeam,
  createTransportSeam,
  sendPlaybackCommand,
} from "./seams";
import { dispatchSettingsCommand as applySettingsCommand } from "./settings-commands";
import type { SettingsCommandTargets } from "./settings-commands";

/**
 * First-party plugin definitions, in registration (dependency) order.
 *
 * The ids here are the single source of truth; the kit validates them (unique,
 * `/^[a-z0-9][a-z0-9._-]*$/i`) and refuses a dependency that is not registered
 * first. None of them depends on another.
 */
export const firstPartyPluginDefinitions: readonly PluginDefinition[] = [
  disableAutoplay,
  gestures,
  dimViewed,
  debloat,
  shortcuts,
  together,
  watchLater,
  sponsorblock,
];

/**
 * The kit owns the overlay window policy (frameless, always-on-top, transparent,
 * no taskbar entry); the app owns `webPreferences`. An overlay gets the SAME
 * sandboxed preload as the music window — that is the only way a panel can reach
 * main — and nothing wider: the preload exposes the channel whitelist and turns
 * the video hook off for this window via {@link OVERLAY_WINDOW_ARGUMENT}.
 */
const overlayWindowOptions = (
  options: OverlayWindowOptions
): BrowserWindowConstructorOptions => {
  const { height, width, x, y } = options;
  const workArea =
    x === undefined || y === undefined
      ? screen.getPrimaryDisplay().workArea
      : screen.getDisplayMatching({ height, width, x, y }).workArea;
  const bounds = clampWindowOptionsToWorkArea(
    { height, width, x, y },
    workArea
  );
  return {
    ...options,
    ...bounds,
    // The one window whose `BrowserWindow` the kit creates, so it receives the
    // shared sandbox block instead of re-stating it (see `app-window.ts`).
    webPreferences: sandboxedWebPreferences("overlay"),
  };
};

/**
 * Config slot the overlay geometry store persists into.
 *
 * App-owned, not a plugin's: it is bookkeeping about windows, keyed
 * `${pluginId}:${name}`, so it lives beside the enable list rather than inside
 * any one plugin's config.
 */
const OVERLAY_GEOMETRY_CONFIG_ID = "overlay-geometry";

/** A move/resize burst writes once, ~a third of a second after it settles. */
const GEOMETRY_DEBOUNCE_MS = 400;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

interface GeometryEntry {
  x: number;
  y: number;
  width?: number;
  height?: number;
}

/** One stored geometry, validated: a half-written or hand-edited entry is
 *  dropped rather than handed to `BrowserWindow` as NaN. */
const readGeometryValue = (value: unknown): GeometryEntry | undefined =>
  isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y)
    ? {
        x: value.x,
        y: value.y,
        ...(isFiniteNumber(value.height) ? { height: value.height } : {}),
        ...(isFiniteNumber(value.width) ? { width: value.width } : {}),
      }
    : undefined;

/**
 * The overlay geometry store, over the app's config store.
 *
 * Read-through rather than cached: the config store is already in memory, and a
 * stale local map would resurrect a geometry the user cleared.
 */
export const createOverlayGeometryStore = (
  configStore: ConfigStore
): OverlayGeometryStore => {
  const readAll = (): Record<string, GeometryEntry> => {
    const stored: unknown = configStore.getPluginConfig(
      OVERLAY_GEOMETRY_CONFIG_ID
    );
    if (!isRecord(stored)) {
      return {};
    }
    const valid: Record<string, GeometryEntry> = {};
    for (const [key, value] of Object.entries(stored)) {
      const geometry = readGeometryValue(value);
      if (geometry !== undefined) {
        valid[key] = geometry;
      }
    }
    return valid;
  };

  return {
    read: (key) => readAll()[key],
    write: (key, geometry) => {
      configStore.setPluginConfig(OVERLAY_GEOMETRY_CONFIG_ID, {
        ...readAll(),
        [key]: geometry,
      });
    },
  };
};

/**
 * Adapts a real `BrowserWindow` to the slice the kit drives.
 *
 * A window the app already closed (or whose renderer is gone) is not an error:
 * teardown runs after Electron may have destroyed windows on the quit path, and
 * touching a destroyed window throws. Both `close` and `focus` are therefore
 * gated, so one dead overlay can never abort the rest of teardown.
 */
const toOverlayWindow = (options: OverlayWindowOptions): OverlayWindowLike => {
  const window = new BrowserWindow(overlayWindowOptions(options));
  const isGone = (): boolean =>
    window.isDestroyed() || window.webContents.isDestroyed();

  return {
    close: () => {
      if (!isGone()) {
        window.close();
      }
    },
    focus: () => {
      if (!isGone()) {
        window.focus();
      }
    },
    show: () => {
      if (!isGone()) {
        window.show();
      }
    },
    showInactive: () => {
      if (!isGone()) {
        window.showInactive();
      }
    },
    loadURL: async (url) => {
      await window.loadURL(url);
    },
    // Subscription, not control flow: the kit hands in the sink it wants and
    // gets the unsubscriber back, so the callback rule does not apply.
    // oxlint-disable-next-line prefer-await-to-callbacks
    onGeometryChange: (callback) => {
      // Four events, two platforms' worth: `move`/`resize` fire continuously on
      // Linux while `moved`/`resized` are the one-shot variants Windows and
      // macOS emit. Listening to both makes the seam platform-independent, and
      // the timer collapses either burst into one write.
      let pending: ReturnType<typeof setTimeout> | undefined;
      const report = (): void => {
        if (pending !== undefined) {
          clearTimeout(pending);
        }
        pending = setTimeout(() => {
          pending = undefined;
          if (isGone()) {
            return;
          }
          const [x, y] = window.getPosition();
          const [width, height] = window.getSize();
          // oxlint-disable-next-line prefer-await-to-callbacks
          callback({ height, width, x, y });
        }, GEOMETRY_DEBOUNCE_MS);
      };

      window.on("move", report);
      window.on("moved", report);
      window.on("resize", report);
      window.on("resized", report);
      return () => {
        if (pending !== undefined) {
          clearTimeout(pending);
          pending = undefined;
        }
        window.off("move", report);
        window.off("moved", report);
        window.off("resize", report);
        window.off("resized", report);
      };
    },
    // Electron's `"closed"` is the only event that means "this window is gone",
    // whichever path destroyed it (the kit's `close` or the user's OS button).
    // The kit frees the overlay name on it, so a window that is already destroyed
    // has to report that on the spot instead of never reporting it at all.
    onClosed: (listener) => {
      if (isGone()) {
        listener();
        return (): void => undefined;
      }
      const report = (): void => {
        listener();
      };
      window.once("closed", report);
      return () => {
        window.off("closed", report);
      };
    },
    webContents: {
      setWindowOpenHandler: (handler) => {
        if (!isGone()) {
          window.webContents.setWindowOpenHandler(handler);
        }
      },
    },
  };
};

/**
 * One start failure's message for the settings badge.
 *
 * Non-empty by contract: the wire schema rejects an empty reason, and an error
 * whose message was blank should still say what happened on the card.
 */
const startFailureMessage = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim() === "" ? "plugin failed to start" : message;
};

export interface WatchPluginRuntimeOptions {
  /** The app's config store; plugin config lives under `plugins[<id>]`. */
  readonly configStore: ConfigStore;
  /** `core.store`, the live playback state every plugin reads. */
  readonly stateStore: LoungeStore;
  /**
   * The main bridge, for the transport seam a plugin sees as `ctx.transport`.
   *
   * Optional because the runtime is also built in tests with no bridge; a
   * context built without it simply has no `transport`.
   */
  readonly bridge?: MainBridge<WatchChannels>;
  /**
   * `config.volume` as it was before the music window could overwrite it.
   *
   * Read before the music window exists (in `index.ts`) so it seeds the
   * restore target instead of a level YouTube may already have restored — see
   * `volume-loop.ts`. `undefined` (a test host, a first launch before anything
   * was stored) restores nothing.
   */
  readonly storedVolume?: number;
  /**
   * Per-plugin startup failures, shared with {@link enablePersistedPlugins} so
   * the snapshot can badge a plugin that did not start. Optional for tests that
   * build the runtime without startup at all.
   */
  readonly startFailures?: Map<string, string>;
  /** Delivers one `plugin-page-event` to the watch page windows. */
  readonly sendPageEvent?: (message: PluginPageEvent) => void;
  /** Reads the browser session's cookies for a URL, for the `ctx.cookies` seam. */
  readonly readCookies?: (url: string) => Promise<readonly SessionCookie[]>;
  /** Loads/removes a web extension for the `ctx.extensions` seam. */
  readonly extensions?: WebExtensionSeam;
  /** Native dialogs and external links for the `ctx.dialogs` seam. */
  readonly dialogs?: DialogsSeam;
  /**
   * Installs the Lounge page UI runtime before any plugin page script runs.
   * Supplied by the host; absent in tests, where `executeJavaScript` is all
   * the seam sees.
   */
  readonly preparePage?: PageUiTargetPreparer;
}

/**
 * Opens one plugin's panel because a user asked for it from the context menu or
 * the settings dialog.
 *
 * The panel normally opens through `plugin-command`, but that command only
 * arrives FROM a panel — a panel that is not open cannot ask to be opened — so
 * those surfaces need a direct path. This is that path, and it reuses the plugin's
 * own `openPanel`, which is not gated by the `autoOpenPanel` config: that config
 * decides what happens at startup, not what a click does.
 *
 * A disabled plugin has no context and nothing to open, so it is refused with a
 * warning rather than left to fail deeper. Opening a panel that is already open
 * is a no-op inside the plugin (the overlay service answers `duplicate-overlay`).
 */
export const openPluginPanel = (
  targets: Pick<PanelCommandTargets, "context" | "definition" | "isEnabled">,
  pluginId: string
): void => {
  const definition = targets.definition(pluginId);

  if (definition?.openPanel === undefined) {
    console.warn(`[lounge-watch] plugin "${pluginId}" owns no panel`);
    return;
  }

  if (!targets.isEnabled(pluginId)) {
    console.warn(`[lounge-watch] plugin "${pluginId}" is not enabled`);
    return;
  }

  const ctx = targets.context(pluginId);

  if (ctx === undefined) {
    console.warn(`[lounge-watch] plugin "${pluginId}" has no active context`);
    return;
  }

  try {
    definition.openPanel(ctx);
  } catch (error: unknown) {
    // Nothing here may throw at the menu: a click that cannot open a window is
    // logged, not turned into an unhandled menu callback.
    console.warn(`[lounge-watch] panel open failed: ${pluginId}`, error);
  }
};

/** The kit runtime plus the one seam only the app can provide. */
export interface WatchPluginRuntime extends PluginRuntime {
  /** Handles one `plugin-command` sent by an overlay panel. */
  readonly dispatchPanelCommand: (
    command: PluginCommand
  ) => PluginCommandResponse | Promise<PluginCommandResponse>;
  /** Handles one `settings-command` sent by the settings dialog. */
  readonly dispatchSettingsCommand: (command: SettingsCommand) => Promise<void>;
  /**
   * Opens one plugin's panel on demand (the context menu and the dialog's
   * open-panel action).
   *
   * Absent from {@link dispatchPanelCommand} on purpose: that one carries a panel
   * command and needs a panel to have sent it.
   */
  readonly openPluginPanel: (pluginId: string) => void;
  /** The snapshot the settings dialog renders; rebuilt on every push. */
  readonly pluginState: () => PluginState;
  /** Dispatches one page-plugin request to the registered method handler. */
  readonly dispatchPageRequest: (
    request: PluginPageRequest
  ) => JsonValue | Promise<JsonValue>;
}

/**
 * Builds the registry and the runtime. Nothing is enabled here: startup calls
 * {@link enablePersistedPlugins} once the core is up.
 */
export const createWatchPluginRuntime = (
  options: WatchPluginRuntimeOptions
): WatchPluginRuntime => {
  // One store subscription owns the whole volume loop: forward to the page,
  // persist, track-start restore, echo suppression (see `volume-loop.ts`).
  const stopVolumeLoop = attachVolumeLoop({
    persist: (level) => {
      try {
        options.configStore.set("volume", level);
      } catch (error: unknown) {
        console.warn("[lounge-watch] could not persist volume", error);
      }
    },
    sendToPage: (level) => {
      sendPlaybackCommand({ type: "volume", value: level });
    },
    stateStore: options.stateStore,
    storedVolume: options.storedVolume,
  });
  // The seams only the app can implement (stage 5). Built once, handed to every
  // context: a plugin toggling one must not build a second listener or registry.
  const shortcutsHost = createKeyboardShortcutHost(globalShortcut);
  const playback = createPlaybackSeam();
  const notify = createNotifySeam();
  const injectHost = createPageInjectHost({
    preparePage: options.preparePage,
  });
  const pageBridgeHost = createPageBridgeHost({
    sendEvent: (message) => {
      options.sendPageEvent?.(message);
    },
  });
  const cookies =
    options.readCookies === undefined
      ? undefined
      : { read: options.readCookies };
  const transport = createTransportSeam(options.bridge);

  const startFailures = options.startFailures ?? new Map<string, string>();

  const registry = createPluginRegistry();
  for (const definition of firstPartyPluginDefinitions) {
    registry.register(definition);
  }

  const definitions = new Map(
    firstPartyPluginDefinitions.map((definition) => [definition.id, definition])
  );
  // Filled as the runtime builds each context: a panel command arrives long
  // after enable and must run against the same context the component used.
  const contexts = new Map<string, PluginContext>();
  const disableSelfRef: { current?: (pluginId: string) => void } = {};

  const runtime = createPluginRuntime({
    configStore: options.configStore,
    // The kit's context factory, mapped to the real stores: `ctx.get`/`ctx.set`
    // go through this config store, `ctx.stateStore` is the core's store, and
    // `ctx.overlay` goes through the window factory above. The wrapper only
    // remembers what it built.
    ctxFactory: (definition, deps) => {
      const ctx = createPluginContext(definition, {
        ...deps,
        // Bound to THIS plugin: the host keeps each plugin's remembered page
        // scripts apart, so one plugin's disable cannot disarm another's reload.
        cookies,
        dialogs: options.dialogs,
        disableSelf: () => {
          setTimeout(() => {
            disableSelfRef.current?.(definition.id);
          }, 0);
        },
        extensions: options.extensions,
        inject: injectHost.forPlugin(definition.id),
        // Bound to THIS plugin: the host tracks its accelerators per plugin id.
        keys: shortcutsHost.forPlugin(definition.id),
        notify,
        pageBridge: pageBridgeHost.forPlugin(definition.id),
        playback,
        transport,
      });
      contexts.set(definition.id, ctx);
      return ctx;
    },
    overlayFactory: createOverlayWindowFactory(toOverlayWindow),
    overlayGeometryStore: createOverlayGeometryStore(options.configStore),
    registry,
    stateStore: options.stateStore,
  });

  const targets: PanelCommandTargets = {
    context: (pluginId) => contexts.get(pluginId),
    definition: (pluginId) => definitions.get(pluginId),
    isEnabled: (pluginId) => runtime.enabled().includes(pluginId),
  };

  const disablePlugin = (pluginId: string): void => {
    runtime.disable(pluginId);
    // `runtime.disable` ran the disposer synchronously, whose `ctx.inject`
    // teardown was dispatched to the live document (the seam records the
    // script and calls `executeJavaScript` before its first await). The slot
    // has served its one purpose — re-run the uninstaller, not the engine —
    // so it is dropped now and a later reload re-runs nothing of this
    // plugin. `contexts.delete` frees the main-process context with it.
    injectHost.clear(pluginId);
    pageBridgeHost.release(pluginId);
    contexts.delete(pluginId);
    // Backstop only: the plugin's own disposer already released its keys, but a
    // global accelerator must not survive its plugin even if it did not.
    shortcutsHost.release(pluginId);
  };
  disableSelfRef.current = disablePlugin;

  const settingsTargets: SettingsCommandTargets = {
    configStore: options.configStore,
    context: (pluginId) => contexts.get(pluginId),
    definition: (pluginId) => definitions.get(pluginId),
    disable: disablePlugin,
    enable: async (pluginId) => {
      try {
        await runtime.enable(pluginId);
        // A successful retry makes the startup failure badge stale.
        startFailures.delete(pluginId);
      } catch (error: unknown) {
        startFailures.set(pluginId, startFailureMessage(error));
        throw error;
      }
    },
    isEnabled: (pluginId) => runtime.enabled().includes(pluginId),
  };

  return {
    ...runtime,
    dispatchPanelCommand: async (command) => {
      const result = await applyPanelCommand(targets, command);
      return toJsonValue(result);
    },
    dispatchSettingsCommand: async (command) => {
      await applySettingsCommand(settingsTargets, command);
    },
    openPluginPanel: (pluginId) => {
      openPluginPanel(targets, pluginId);
    },
    dispatchPageRequest: (request) => pageBridgeHost.dispatch(request),
    pluginState: () =>
      buildPluginState({
        configStore: options.configStore,
        definitions: firstPartyPluginDefinitions,
        enabled: runtime.enabled(),
        startFailures,
      }),
    // The volume loop and the two seams outlive individual plugins, so they are
    // stopped with the runtime rather than with a plugin disposer.
    dispose: () => {
      stopVolumeLoop();
      try {
        shortcutsHost.dispose();
      } catch (error: unknown) {
        console.warn("[lounge-watch] shortcut dispose failed", error);
      }
      pageBridgeHost.clear();
      runtime.dispose();
      // The runtime is gone and nothing can resolve a context again; a fresh
      // map (and a fresh host memory, once reopened windows re-register) keeps
      // shutdown from leaving references behind.
      contexts.clear();
    },
  };
};

/**
 * Enables everything the user had enabled last run, in persisted order.
 *
 * One failing plugin must not stop the others, so each enable is caught and
 * logged on its own, and recorded in `failures` so the settings dialog can
 * badge the plugin that did not start. Returns the ids that are now running.
 *
 * A failure must not erase the user's intent: the runtime persists the enable
 * list on every successful activate, so a failed id would otherwise disappear
 * from the list the moment a later plugin starts. When any startup enable fails
 * the original persisted selection is written back (with any ids the runtime
 * enabled on its own appended), so the failed plugin is retried next launch.
 */
export const enablePersistedPlugins = async (
  runtime: PluginRuntime,
  configStore: ConfigStore,
  failures: Map<string, string>
): Promise<readonly string[]> => {
  const running: string[] = [];

  // First run (enable list never persisted): enable nothing and persist the
  // empty selection. "All off" and "cleared on purpose" then mean the same
  // thing, so clearing the list cannot silently be undone by a later launch.
  if (configStore.getPluginConfig(ENABLED_PLUGINS_CONFIG_ID) === undefined) {
    configStore.setPluginConfig(ENABLED_PLUGINS_CONFIG_ID, { enabled: [] });
    return running;
  }

  const persisted = readEnabledPluginIds(configStore);
  let failed = false;

  for (const id of persisted) {
    try {
      // Sequential on purpose: the persisted list is enable-ordered, and one
      // failing plugin must not cancel the ones behind it.
      // oxlint-disable-next-line no-await-in-loop
      await runtime.enable(id);
      running.push(id);
      failures.delete(id);
      console.info(`[lounge-watch] plugin enabled: ${id}`);
    } catch (error: unknown) {
      failed = true;
      failures.set(id, startFailureMessage(error));
      console.warn(`[lounge-watch] plugin enable failed: ${id}`, error);
    }
  }

  if (failed) {
    const runningNow = runtime.enabled();
    const intent = [
      ...persisted,
      ...runningNow.filter((id) => !persisted.includes(id)),
    ];
    configStore.setPluginConfig(ENABLED_PLUGINS_CONFIG_ID, {
      enabled: intent,
    });
  }

  return running;
};

/**
 * Shutdown: disable what is running (reverse enable order, so dependents go
 * before their dependencies) and dispose the runtime, which closes every
 * remaining overlay.
 */
export const disposePluginRuntime = (runtime: PluginRuntime): void => {
  // Deliberately NOT disabling each plugin: `disable` removes the id from the
  // persisted enable list, and shutdown must preserve the user's selection.
  // `dispose` tears down components, overlays and contexts without touching
  // the list.
  try {
    runtime.dispose();
  } catch (error: unknown) {
    console.warn("[lounge-watch] plugin runtime dispose failed", error);
  }
};
