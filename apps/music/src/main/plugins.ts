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
  LoungeChannels,
  MainBridge,
  PlaybackCommand,
  PluginCommand,
  PluginCommandResponse,
  PluginState,
  SettingsCommand,
} from "@lounge/ipc";
import { SPEED_MAX, SPEED_MIN } from "@lounge/ipc";
import adblocker from "@lounge/plugin-adblocker";
import channelDefaults from "@lounge/plugin-channel-defaults";
import countryCharts from "@lounge/plugin-country-charts";
import dislikedFilter from "@lounge/plugin-disliked-filter";
import duplicateFinder from "@lounge/plugin-duplicate-finder";
import {
  createOverlayWindowFactory,
  createPluginContext,
  createPluginRegistry,
  createPluginRuntime,
  ENABLED_PLUGINS_CONFIG_ID,
  readEnabledPluginIds,
} from "@lounge/plugin-kit";
import type {
  OverlayGeometryStore,
  OverlayWindowLike,
  OverlayWindowOptions,
  PluginContext,
  PluginDefinition,
  PluginRuntime,
  SessionCookie,
  TransportSeam,
} from "@lounge/plugin-kit";
import notifications from "@lounge/plugin-notifications";
import pictureInPicture from "@lounge/plugin-picture-in-picture";
import playbackSpeed from "@lounge/plugin-playback-speed";
import preciseVolume from "@lounge/plugin-precise-volume";
import shortcuts from "@lounge/plugin-shortcuts";
import sleepTimer from "@lounge/plugin-sleep-timer";
import statsForNerds from "@lounge/plugin-stats-for-nerds";
import syncedLyrics from "@lounge/plugin-synced-lyrics";
import together from "@lounge/plugin-together";
import videoToggle from "@lounge/plugin-video-toggle";
import vimMode from "@lounge/plugin-vim-mode";
import { attachVolumeLoop } from "@lounge/shell/volume-loop";
import { clampWindowOptionsToWorkArea } from "@lounge/shell/window-bounds";
import { toJsonValue } from "@lounge/store";
import type { ConfigStore } from "@lounge/store";
import {
  BrowserWindow,
  globalShortcut,
  Notification,
  screen,
  systemPreferences,
} from "electron";
import type { BrowserWindowConstructorOptions } from "electron";

import { sandboxedWebPreferences } from "./app-window";
import { dispatchPanelCommand as applyPanelCommand } from "./panel-commands";
import type { PanelCommandTargets } from "./panel-commands";
import { buildPluginState } from "./plugin-state";
import type { WebRequestLike } from "./request-block";
import { createRequestBlocker } from "./request-block";
import { dispatchSettingsCommand as applySettingsCommand } from "./settings-commands";
import type { SettingsCommandTargets } from "./settings-commands";
import { isTransportTarget, sendTransportCommand } from "./transport";

/**
 * First-party plugin definitions, in registration (dependency) order.
 *
 * The ids here are the single source of truth; the kit validates them (unique,
 * `/^[a-z0-9][a-z0-9._-]*$/i`) and refuses a dependency that is not registered
 * first. None of them depends on another.
 */
export const firstPartyPluginDefinitions: readonly PluginDefinition[] = [
  preciseVolume,
  channelDefaults,
  shortcuts,
  adblocker,
  pictureInPicture,
  playbackSpeed,
  syncedLyrics,
  together,
  vimMode,
  notifications,
  sleepTimer,
  videoToggle,
  dislikedFilter,
  statsForNerds,
  duplicateFinder,
  countryCharts,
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
 * Sends one `playback-command` to every live music window.
 *
 * Only the music page is targeted ({@link isTransportTarget}): an overlay is a
 * `data:` document with no `<video>` in it, so a command sent there would have
 * nowhere to land. A window destroyed mid-teardown is skipped, never thrown on.
 *
 * Exported because the app's other command entry points (MPRIS, via
 * `index.ts`) must reuse this exact delivery path rather than re-implement the
 * targeting rule.
 */
export const sendPlaybackCommand = (command: PlaybackCommand): void => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!isTransportTarget(window)) {
      continue;
    }
    try {
      window.webContents.send("playback-command", command);
    } catch (error: unknown) {
      console.warn("[lounge-music] playback command rejected", error);
    }
  }
};

/**
 * The transport seam a plugin receives.
 *
 * No bridge (a runtime built without one, e.g. in tests) means no seam, so a
 * component sees `ctx.transport === undefined` and degrades as documented.
 */
const createTransportSeam = (
  bridge: MainBridge<LoungeChannels> | undefined
): TransportSeam | undefined => {
  if (bridge === undefined) {
    return undefined;
  }

  return {
    send: (action) => {
      // Windows are looked up per call: the music window can be reopened, and an
      // overlay closing must never leave this holding a destroyed one.
      sendTransportCommand(bridge, BrowserWindow.getAllWindows(), action);
    },
  };
};

/**
 * The slice of a `BrowserWindow` the page-inject seam drives.
 *
 * The same structural seam `./transport` and `./snapshot-targets` use: the seam
 * only ever asks whether the window is a live music page, injects one script
 * into it, and hooks that window's own reload, so that is all it names instead
 * of a whole `BrowserWindow`.
 */
interface InjectableWindow {
  readonly isDestroyed: () => boolean;
  readonly webContents: {
    /** A reload keeps the id, which is what the seam keys its memory on. */
    readonly id: number;
    /** Present so {@link isTransportTarget} can decide a window is a music page. */
    readonly send: (channel: string, payload: unknown) => void;
    readonly getURL: () => string;
    readonly isDestroyed: () => boolean;
    readonly executeJavaScript: (script: string) => Promise<unknown>;
    readonly on: (event: "did-finish-load", listener: () => void) => void;
    readonly once: (event: "destroyed", listener: () => void) => void;
  };
}

/**
 * Runs one page-world script in one window, logging instead of throwing.
 *
 * A window destroyed mid-teardown, or a page that refuses the script, must not
 * turn a plugin's disable path into an exception; the seam's contract is that it
 * tried, not that the page accepted.
 */
const injectIntoWindow = async (
  window: InjectableWindow,
  script: string
): Promise<void> => {
  try {
    await window.webContents.executeJavaScript(script);
  } catch (error: unknown) {
    console.warn("[lounge-music] page script rejected", error);
  }
};

/** What the seam remembers about one music window. */
interface RememberedPage {
  /** The newest script each plugin delivered there, keyed by plugin id. */
  readonly scripts: Map<string, string>;
  /** The window it was delivered to, for the re-run after a reload. */
  readonly window: InjectableWindow;
}

/**
 * The page seam, one instance per plugin.
 *
 * `forPlugin` binds the memory to one plugin id, which is what keeps two
 * injecting plugins independent: what a reload re-runs of one plugin is exactly
 * what that plugin last delivered, and nothing another plugin does can change it.
 */
export interface MusicPageInjectHost {
  /** A page seam bound to one plugin, so its remembered scripts are its own. */
  readonly forPlugin: (
    pluginId: string
  ) => NonNullable<PluginContext["inject"]>;
  /**
   * Forgets everything a disabled plugin last delivered, on every watched
   * music window. Called after its disposer's teardown script has been
   * dispatched to the live document, so a later `did-finish-load` re-runs
   * nothing of this plugin while every other plugin's slot stays intact.
   */
  readonly clear: (pluginId: string) => void;
}

/**
 * The seam the app hands to every plugin context (`ctx.inject`)
 *
 * The ONE way a plugin may run code in the music page, and only for a
 * user-facing interaction engine: the script is executed in the page's main
 * world, where it can listen for keys and drive the page's own focus/scroll. It
 * is deliberately not a data path — everything the integration layer knows about
 * playback still arrives through CDP network traffic and `<video>` events, so a
 * plugin cannot use this to read state back.
 *
 * Targeting reuses the transport window filter ({@link isTransportTarget}): the
 * music page is the only window whose world is a music page, while an overlay is
 * a `data:` document and the settings/debug windows are `file:` pages. Windows
 * are looked up per call (the music window can be reopened) and a failure is
 * logged, not thrown: the seam promises delivery nowhere, only that it tried.
 *
 * ## Surviving a full page load
 *
 * An injected engine lives in the page's world, so a real navigation (F5, a
 * renderer crash reload, a link that leaves the SPA) takes it with the document.
 * That used to mean "disable and re-enable the plugin", which is not a keyboard
 * feature a user should have to know about. The seam therefore remembers the
 * newest script per plugin per music window (keyed by `webContents.id`, which a
 * reload keeps) and runs them again when that window finishes loading a new
 * document.
 *
 * `did-finish-load` is the right event for this: it fires once per real document
 * load, after the DOM exists — unlike `did-navigate`, which fires before the page
 * can be scripted — and it does not fire for an in-page route change, so SPA
 * navigation does not re-run anything. A re-run would be harmless anyway (every
 * engine guards its own install with a page flag), which is what keeps the seam
 * honest when a plugin is fast and a reload is unlucky.
 *
 * ## Ownership: one memory per plugin, and no shared switch
 *
 * The decision to re-run is the seam's, made from what each plugin last
 * delivered. A plugin owns its slot in that memory by delivering a script there,
 * and a newer delivery replaces it. Disposing therefore means delivering the
 * teardown script — which both injecting plugins do — so a later reload re-runs
 * the uninstaller rather than the engine, and no plugin can silence another
 * plugin's re-run. There is deliberately no seam-wide or per-plugin flag: an off
 * switch two plugins can write is exactly how one disable used to delete the
 * other's layer.
 */
export const createPageInjectHost = (): MusicPageInjectHost => {
  const pages = new Map<number, RememberedPage>();
  const watched = new Set<number>();
  /**
   * The newest script each plugin delivered, including while no music window
   * existed yet. Startup enables plugins before the first page navigation
   * (`startMusicSession`), so an injecting plugin's initial delivery often
   * finds only the still-blank music window; the script must survive until
   * that window's first document finishes loading.
   */
  const latestScripts = new Map<string, string>();

  const deliverAll = (
    window: InjectableWindow,
    entry: RememberedPage
  ): void => {
    for (const script of entry.scripts.values()) {
      void injectIntoWindow(window, script);
    }
  };

  const watch = (window: InjectableWindow, id: number): void => {
    if (watched.has(id)) {
      return;
    }
    let alive = true;
    try {
      watched.add(id);
      const deliverIfMusic = (): void => {
        if (!alive || !isTransportTarget(window)) {
          return;
        }
        let entry = pages.get(id);
        if (entry === undefined) {
          if (latestScripts.size === 0) {
            return;
          }
          // A window that existed before its first music navigation (the
          // startup main window) gets its queued scripts on that first load.
          entry = { scripts: new Map(latestScripts), window };
          pages.set(id, entry);
        } else {
          for (const [pluginId, script] of latestScripts) {
            if (!entry.scripts.has(pluginId)) {
              entry.scripts.set(pluginId, script);
            }
          }
        }
        deliverAll(window, entry);
      };
      window.webContents.on("did-finish-load", deliverIfMusic);
      window.webContents.once("destroyed", () => {
        alive = false;
        watched.delete(id);
        pages.delete(id);
      });
    } catch (error: unknown) {
      // A renderer that is already gone cannot reload; nothing to hook up.
      console.warn("[lounge-music] page reload hook skipped", error);
    }
  };

  return {
    clear: (pluginId) => {
      latestScripts.delete(pluginId);
      for (const entry of pages.values()) {
        entry.scripts.delete(pluginId);
      }
    },
    forPlugin: (pluginId) => ({
      page: async (script) => {
        latestScripts.set(pluginId, script);
        const targets = BrowserWindow.getAllWindows().filter((window) =>
          isTransportTarget(window)
        );
        for (const window of BrowserWindow.getAllWindows()) {
          const { id } = window.webContents;
          if (isTransportTarget(window)) {
            const entry = pages.get(id);
            const scripts = entry?.scripts ?? new Map<string, string>();
            scripts.set(pluginId, script);
            pages.set(id, entry ?? { scripts, window });
            watch(window, id);
          } else if (
            !window.isDestroyed() &&
            !window.webContents.isDestroyed() &&
            (window.webContents.getURL() === "" ||
              window.webContents.getURL() === "about:blank")
          ) {
            watch(window, id);
          }
        }
        await Promise.all(
          targets.map(async (window) => {
            await injectIntoWindow(window, script);
          })
        );
      },
    }),
  };
};

/** Smallest/largest rate the element accepts; the wire schema clamps too. */
const clampRate = (rate: number): number => {
  if (!Number.isFinite(rate)) {
    return 1;
  }
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, rate));
};

/**
 * The playback seam a plugin receives: absolute rate and picture-in-picture.
 *
 * Both are one `playback-command` to the music window, applied by the preload to
 * the page's own `<video>` element — the same destination the volume forwarder
 * writes to, and the same window filter. Fire-and-forget by contract: the page's
 * answer (PiP can refuse without transient activation) is logged by the preload,
 * not returned here.
 */
const createPlaybackSeam = (): NonNullable<PluginContext["playback"]> => ({
  enterPip: () => {
    sendPlaybackCommand({ type: "pip" });
  },
  seek: (seconds) => {
    if (!Number.isFinite(seconds)) {
      return;
    }
    sendPlaybackCommand({ seconds: Math.max(0, seconds), type: "seek" });
  },
  setSpeed: (rate) => {
    sendPlaybackCommand({ rate: clampRate(rate), type: "speed" });
  },
});

/** The app half of the `ctx.notify` seam. */
const createNotifySeam = (): NonNullable<PluginContext["notify"]> => ({
  show: (title, body) => {
    // Per call, not once: a desktop can gain or lose a notification service (a
    // session bus restart) while the app runs, and a plugin cannot retry.
    if (!Notification.isSupported()) {
      console.info(
        "[lounge-music] this desktop cannot show notifications; dropping a track toast"
      );
      return;
    }
    try {
      const notification = new Notification({ body, title });
      // Nothing here holds the object: a refused toast must not become an
      // unhandled emitter error on the way out.
      notification.on("failed", (_event, error) => {
        const macHint =
          process.platform === "darwin"
            ? " (macOS notifications require a code-signed app)"
            : "";
        console.warn(`[lounge-music] notification failed${macHint}`, error);
      });
      notification.show();
    } catch (error: unknown) {
      console.warn("[lounge-music] notification could not be shown", error);
    }
  },
});

/** The slice of Electron's `globalShortcut` the keys seam drives. */
interface ShortcutRegistry {
  readonly register: (accelerator: string, callback: () => void) => boolean;
  readonly unregister: (accelerator: string) => void;
}

/** The app half of the `ctx.keys` seam, plus the bookkeeping teardown needs. */
interface KeyboardShortcutHost {
  /** A seam bound to one plugin, so its accelerators can be released. */
  readonly forPlugin: (pluginId: string) => NonNullable<PluginContext["keys"]>;
  /** Releases every accelerator one plugin registered. */
  readonly release: (pluginId: string) => void;
  /** Releases everything, for runtime shutdown. */
  readonly dispose: () => void;
}

/**
 * Tracks which plugin registered which accelerator, over Electron's registry.
 *
 * The tracking is what makes teardown honest: a disabled plugin's keys are
 * released even if its own disposer missed one, and shutdown releases whatever
 * is left. Registering an accelerator the desktop already holds (another app, or
 * a second plugin here) is not an error — Electron answers `false`, which is
 * logged instead of thrown.
 */
const createKeyboardShortcutHost = (
  registry: ShortcutRegistry
): KeyboardShortcutHost => {
  const owned = new Map<string, Set<string>>();

  const unregister = (accelerator: string): void => {
    try {
      registry.unregister(accelerator);
    } catch (error: unknown) {
      console.warn(
        `[lounge-music] shortcut "${accelerator}" could not be released`,
        error
      );
    }
  };

  let promptedForMediaAccessibility = false;
  const ensureMacMediaKeyAccessibility = (accelerator: string): void => {
    if (process.platform !== "darwin" || !accelerator.startsWith("Media")) {
      return;
    }
    try {
      if (systemPreferences.isTrustedAccessibilityClient(false)) {
        return;
      }
      if (!promptedForMediaAccessibility) {
        promptedForMediaAccessibility = true;
        systemPreferences.isTrustedAccessibilityClient(true);
      }
      console.warn(
        `[lounge-music] "${accelerator}" needs Accessibility permission for macOS media keys: System Settings > Privacy & Security > Accessibility`
      );
    } catch (error: unknown) {
      console.warn(
        "[lounge-music] could not check macOS Accessibility permission",
        error
      );
    }
  };

  const forPlugin = (pluginId: string): NonNullable<PluginContext["keys"]> => {
    const accelerators = owned.get(pluginId) ?? new Set<string>();
    owned.set(pluginId, accelerators);

    return {
      register: (accelerator, handler) => {
        accelerators.add(accelerator);
        ensureMacMediaKeyAccessibility(accelerator);
        try {
          if (!registry.register(accelerator, handler)) {
            console.warn(
              `[lounge-music] shortcut "${accelerator}" is already taken or invalid`
            );
          }
        } catch (error: unknown) {
          console.warn(
            `[lounge-music] shortcut "${accelerator}" could not be registered`,
            error
          );
        }
      },
      unregister: (accelerator) => {
        accelerators.delete(accelerator);
        unregister(accelerator);
      },
    };
  };

  const release = (pluginId: string): void => {
    const accelerators = owned.get(pluginId);
    owned.delete(pluginId);
    for (const accelerator of accelerators ?? []) {
      unregister(accelerator);
    }
  };

  return {
    dispose: () => {
      // Safe to iterate `owned` while releasing: each step deletes only the key
      // the iterator is on.
      for (const pluginId of owned.keys()) {
        release(pluginId);
      }
    },
    forPlugin,
    release,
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

export interface MusicPluginRuntimeOptions {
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
  readonly bridge?: MainBridge<LoungeChannels>;
  /**
   * The web-request filter of the session the music window uses, for the
   * `ctx.requests` seam. Optional for the same reason as {@link bridge}.
   */
  readonly webRequest?: WebRequestLike;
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
  /** Reads the browser session's cookies for a URL, for the `ctx.cookies` seam. */
  readonly readCookies?: (url: string) => Promise<readonly SessionCookie[]>;
}

/**
 * Opens one plugin's panel because a user asked for it from the context menu or
 * the settings dialog.
 *
 * The panel normally opens through `plugin-command`, but that command only
 * arrives FROM a panel — a panel that is not open cannot ask to be opened — so
 * those surfaces need a direct path. This is that path, and it reuses the plugin's
 * own `openPanel`; panels are opt-in fallbacks or pop-outs, so nothing opens
 * one at startup any more.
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
    console.warn(`[lounge-music] plugin "${pluginId}" owns no panel`);
    return;
  }

  if (!targets.isEnabled(pluginId)) {
    console.warn(`[lounge-music] plugin "${pluginId}" is not enabled`);
    return;
  }

  const ctx = targets.context(pluginId);

  if (ctx === undefined) {
    console.warn(`[lounge-music] plugin "${pluginId}" has no active context`);
    return;
  }

  try {
    definition.openPanel(ctx);
  } catch (error: unknown) {
    // Nothing here may throw at the menu: a click that cannot open a window is
    // logged, not turned into an unhandled menu callback.
    console.warn(`[lounge-music] panel open failed: ${pluginId}`, error);
  }
};

/** The kit runtime plus the one seam only the app can provide. */
export interface MusicPluginRuntime extends PluginRuntime {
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
}

/**
 * Builds the registry and the runtime. Nothing is enabled here: startup calls
 * {@link enablePersistedPlugins} once the core is up.
 */
export const createMusicPluginRuntime = (
  options: MusicPluginRuntimeOptions
): MusicPluginRuntime => {
  // One store subscription owns the whole volume loop: forward to the page,
  // persist, track-start restore, echo suppression (see `volume-loop.ts`).
  const stopVolumeLoop = attachVolumeLoop({
    persist: (level) => {
      try {
        options.configStore.set("volume", level);
      } catch (error: unknown) {
        console.warn("[lounge-music] could not persist volume", error);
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
  const injectHost = createPageInjectHost();
  const transport = createTransportSeam(options.bridge);
  const cookies =
    options.readCookies === undefined
      ? undefined
      : { read: options.readCookies };
  const requests =
    options.webRequest === undefined
      ? undefined
      : createRequestBlocker({ webRequest: options.webRequest });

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
        inject: injectHost.forPlugin(definition.id),
        // Bound to THIS plugin: the host tracks its accelerators per plugin id.
        keys: shortcutsHost.forPlugin(definition.id),
        cookies,
        notify,
        playback,
        requests,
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

  const settingsTargets: SettingsCommandTargets = {
    configStore: options.configStore,
    context: (pluginId) => contexts.get(pluginId),
    definition: (pluginId) => definitions.get(pluginId),
    disable: (pluginId) => {
      runtime.disable(pluginId);
      // `runtime.disable` ran the disposer synchronously, whose `ctx.inject`
      // teardown was dispatched to the live document (the seam records the
      // script and calls `executeJavaScript` before its first await). The slot
      // has served its one purpose — re-run the uninstaller, not the engine —
      // so it is dropped now and a later reload re-runs nothing of this
      // plugin. `contexts.delete` frees the main-process context with it.
      injectHost.clear(pluginId);
      contexts.delete(pluginId);
      // Backstop only: the plugin's own disposer already released its keys, but a
      // global accelerator must not survive its plugin even if it did not.
      shortcutsHost.release(pluginId);
    },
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
        requests?.dispose();
      } catch (error: unknown) {
        console.warn("[lounge-music] request blocker dispose failed", error);
      }
      try {
        shortcutsHost.dispose();
      } catch (error: unknown) {
        console.warn("[lounge-music] shortcut dispose failed", error);
      }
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
      console.info(`[lounge-music] plugin enabled: ${id}`);
    } catch (error: unknown) {
      failed = true;
      failures.set(id, startFailureMessage(error));
      console.warn(`[lounge-music] plugin enable failed: ${id}`, error);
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
    console.warn("[lounge-music] plugin runtime dispose failed", error);
  }
};
