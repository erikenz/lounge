/**
 * Plugin runtime wiring — the app's only plugin concern.
 *
 * The kit owns the contract, the registry, the runtime and the overlay policy.
 * This module supplies the two things only the app has: a real Electron window
 * factory for overlays, and the real stores (`configStore`, `core.store`) a
 * plugin context is built from.
 *
 * Registration is one list in one place: the four first-party plugins, in
 * registration (dependency) order.
 *
 * The volume forwarder lives here too, because it is the seam the plugin-side
 * volume writes need: a plugin writes `state.playback.volume`, this forwards it to
 * the page's `<video>` element, and the video hook's `volumechange` echo is
 * filtered out by the last-value comparison.
 *
 * Panels talk back through this module as well: an overlay panel sends
 * `plugin-command` over the bridge, {@link dispatchPanelCommand} resolves the
 * plugin (registered *and* enabled), and hands the action to that plugin's own
 * `handlePanelCommand`. The plugin performs its normal writes against its real
 * context, so a panel cannot invent a second data path.
 *
 * The settings window uses the same seams for its two needs: a command that
 * enables/disables a plugin or writes one config path (`dispatchSettingsCommand`),
 * and the registry snapshot it renders (`pluginState`).
 */

import type { LoungeStore } from "@lounge/core";
import type {
  PlaybackCommand,
  PluginCommand,
  PluginState,
  SettingsCommand,
} from "@lounge/ipc";
import channelDefaults from "@lounge/plugin-channel-defaults";
import {
  createOverlayWindowFactory,
  createPluginContext,
  createPluginRegistry,
  createPluginRuntime,
  ENABLED_PLUGINS_CONFIG_ID,
  readEnabledPluginIds,
} from "@lounge/plugin-kit";
import type {
  OverlayWindowLike,
  OverlayWindowOptions,
  PluginContext,
  PluginDefinition,
  PluginRuntime,
} from "@lounge/plugin-kit";
import preciseVolume from "@lounge/plugin-precise-volume";
import skipClipboard from "@lounge/plugin-skip-clipboard";
import volumeStep from "@lounge/plugin-volume-step";
import type { ConfigStore } from "@lounge/store";
import { BrowserWindow } from "electron";
import type { BrowserWindowConstructorOptions } from "electron";

import { OVERLAY_WINDOW_ARGUMENT } from "../shared/overlay-window";
import {
  dispatchPanelCommand as applyPanelCommand,
  panelCommandHandlers,
} from "./panel-commands";
import type { PanelCommandTargets } from "./panel-commands";
import { PRELOAD_PATH } from "./paths";
import { buildPluginState } from "./plugin-state";
import { dispatchSettingsCommand as applySettingsCommand } from "./settings-commands";
import type { SettingsCommandTargets } from "./settings-commands";

/**
 * First-party plugin definitions, in registration (dependency) order.
 *
 * The ids here are the single source of truth; the kit validates them (unique,
 * `/^[a-z0-9][a-z0-9._-]*$/i`) and refuses a dependency that is not registered
 * first. None of the four depends on another.
 */
export const firstPartyPluginDefinitions: readonly PluginDefinition[] = [
  preciseVolume,
  skipClipboard,
  channelDefaults,
  volumeStep,
];

/** Origin the music window loads; every overlay is a `data:` document instead. */
const MUSIC_ORIGIN = "https://music.youtube.com";
/** A smaller difference is the echo of what was just forwarded. */
const VOLUME_FORWARD_EPSILON = 0.001;

/**
 * The kit owns the overlay window policy (frameless, always-on-top, transparent,
 * no taskbar entry); the app owns `webPreferences`. An overlay gets the SAME
 * sandboxed preload as the music window — that is the only way a panel can reach
 * main — and nothing wider: the preload exposes the channel whitelist and turns
 * the video hook off for this window via {@link OVERLAY_WINDOW_ARGUMENT}.
 */
const overlayWindowOptions = (
  options: OverlayWindowOptions
): BrowserWindowConstructorOptions => ({
  ...options,
  webPreferences: {
    additionalArguments: [OVERLAY_WINDOW_ARGUMENT],
    contextIsolation: true,
    nodeIntegration: false,
    preload: PRELOAD_PATH,
    sandbox: true,
    spellcheck: false,
    webSecurity: true,
  },
});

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
    loadURL: (url) => window.loadURL(url),
    webContents: {
      setWindowOpenHandler: (handler) => {
        if (!isGone()) {
          window.webContents.setWindowOpenHandler(handler);
        }
      },
    },
  };
};

const clampLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

/**
 * Sends one `playback-command`, the way `MainBridge.send` does it: a typed,
 * already-clamped payload straight to the music window's `webContents`.
 *
 * Only the music page is targeted: an overlay is a `data:` document with no
 * `<video>` in it, so a command sent there would have nowhere to land.
 */
const sendVolumeCommand = (value: number): void => {
  const command: PlaybackCommand = { type: "volume", value: clampLevel(value) };

  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      continue;
    }
    if (!window.webContents.getURL().startsWith(MUSIC_ORIGIN)) {
      continue;
    }
    try {
      window.webContents.send("playback-command", command);
    } catch (error: unknown) {
      console.warn("[lounge-music] volume command rejected", error);
    }
  }
};

/**
 * Forwards plugin-driven volume changes to the page's `<video>` element.
 *
 * A plugin writes `state.playback.volume`; the hook applies it, and the resulting
 * `volumechange` comes back through the core and re-publishes the same level. The
 * last forwarded value (with the 0.001 dead band) is what ends that loop. Returns
 * the unsubscribe, so the runtime's disposer can stop it.
 */
export const attachVolumeForwarder = (
  stateStore: LoungeStore
): (() => void) => {
  let lastForwarded = clampLevel(stateStore.get().playback.volume);

  return stateStore.subscribe((state) => {
    const volume = clampLevel(state.playback.volume);
    if (Math.abs(volume - lastForwarded) < VOLUME_FORWARD_EPSILON) {
      return;
    }
    lastForwarded = volume;
    sendVolumeCommand(volume);
  });
};

export interface MusicPluginRuntimeOptions {
  /** The app's config store; plugin config lives under `plugins[<id>]`. */
  readonly configStore: ConfigStore;
  /** `core.store`, the live playback state every plugin reads. */
  readonly stateStore: LoungeStore;
}

/** The kit runtime plus the one seam only the app can provide. */
export interface MusicPluginRuntime extends PluginRuntime {
  /** Handles one `plugin-command` sent by an overlay panel. */
  readonly dispatchPanelCommand: (command: PluginCommand) => void;
  /** Handles one `settings-command` sent by the settings window. */
  readonly dispatchSettingsCommand: (command: SettingsCommand) => Promise<void>;
  /** The snapshot the settings window renders; rebuilt on every push. */
  readonly pluginState: () => PluginState;
}

/**
 * Builds the registry and the runtime. Nothing is enabled here: startup calls
 * {@link enablePersistedPlugins} once the core is up.
 */
export const createMusicPluginRuntime = (
  options: MusicPluginRuntimeOptions
): MusicPluginRuntime => {
  const stopVolumeForwarder = attachVolumeForwarder(options.stateStore);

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

  const runtime = createPluginRuntime({
    configStore: options.configStore,
    // The kit's context factory, mapped to the real stores: `ctx.get`/`ctx.set`
    // go through this config store, `ctx.stateStore` is the core's store, and
    // `ctx.overlay` goes through the window factory above. The wrapper only
    // remembers what it built.
    ctxFactory: (definition, deps) => {
      const ctx = createPluginContext(definition, deps);
      contexts.set(definition.id, ctx);
      return ctx;
    },
    overlayFactory: createOverlayWindowFactory(toOverlayWindow),
    registry,
    stateStore: options.stateStore,
  });

  const targets: PanelCommandTargets = {
    context: (pluginId) => contexts.get(pluginId),
    definition: (pluginId) => definitions.get(pluginId),
    handler: (pluginId) => panelCommandHandlers.get(pluginId),
    isEnabled: (pluginId) => runtime.enabled().includes(pluginId),
  };

  const settingsTargets: SettingsCommandTargets = {
    context: (pluginId) => contexts.get(pluginId),
    definition: (pluginId) => definitions.get(pluginId),
    disable: (pluginId) => runtime.disable(pluginId),
    enable: (pluginId) => runtime.enable(pluginId),
    isEnabled: (pluginId) => runtime.enabled().includes(pluginId),
  };

  return {
    ...runtime,
    dispatchPanelCommand: (command) => applyPanelCommand(targets, command),
    dispatchSettingsCommand: (command) =>
      applySettingsCommand(settingsTargets, command),
    pluginState: () =>
      buildPluginState({
        configStore: options.configStore,
        definitions: firstPartyPluginDefinitions,
        enabled: runtime.enabled(),
      }),
    // The forwarder outlives individual plugins, so it is stopped with the
    // runtime rather than with a plugin disposer.
    dispose: () => {
      stopVolumeForwarder();
      runtime.dispose();
    },
  };
};

/**
 * Enables everything the user had enabled last run, in persisted order.
 *
 * One failing plugin must not stop the others, so each enable is caught and
 * logged on its own. Returns the ids that are now running.
 */
export const enablePersistedPlugins = async (
  runtime: PluginRuntime,
  configStore: ConfigStore
): Promise<readonly string[]> => {
  const running: string[] = [];

  // First run (enable list never persisted): all first-party plugins start
  // enabled. Once the list exists, only the user's persisted selection runs —
  // clearing it on purpose must keep everything off.
  if (configStore.getPluginConfig(ENABLED_PLUGINS_CONFIG_ID) === undefined) {
    for (const definition of firstPartyPluginDefinitions) {
      // oxlint-disable-next-line no-await-in-loop
      await runtime.enable(definition.id);
      running.push(definition.id);
      console.info(
        `[lounge-music] plugin enabled by default: ${definition.id}`
      );
    }
    return running;
  }

  for (const id of readEnabledPluginIds(configStore)) {
    try {
      // Sequential on purpose: the persisted list is enable-ordered, and one
      // failing plugin must not cancel the ones behind it.
      // oxlint-disable-next-line no-await-in-loop
      await runtime.enable(id);
      running.push(id);
      console.info(`[lounge-music] plugin enabled: ${id}`);
    } catch (error: unknown) {
      console.warn(`[lounge-music] plugin enable failed: ${id}`, error);
    }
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
    console.warn("[lounge-music] plugin runtime dispose failed", error);
  }
};
