import path from "node:path";

import { createIntegrationCore } from "@lounge/core";
import type { IntegrationCore, LoungeState } from "@lounge/core";
import { createMainBridge, loungeChannels } from "@lounge/ipc";
import type {
  LoungeChannels,
  MainBridge,
  PluginCommand,
  VideoEvent,
  VideoHealth,
} from "@lounge/ipc";
import { createConfigStore } from "@lounge/store";
import type { ConfigStore, WindowState } from "@lounge/store";
import { app, BrowserWindow, ipcMain, Menu } from "electron";
import type { BrowserWindowConstructorOptions } from "electron";

import { toWebContentsLike } from "./cdp-adapter";
import { createFixtureSink } from "./fixture-sink";
import { PRELOAD_PATH } from "./paths";
import {
  createMusicPluginRuntime,
  disposePluginRuntime,
  enablePersistedPlugins,
} from "./plugins";
import { toStateSnapshot } from "./state-snapshot";
import { createVideoEventBus } from "./video-event-bus";
import { toCoreVideoEvent } from "./video-event-map";

// App identity on Linux: the XDG app_id (Wayland) / WM_CLASS (X11) that
// desktop window rules (e.g. Hyprland workspace 8) key on. Must run before
// `app` is ready and match the installed .desktop file.
app.setDesktopName("com.loungemusic.app");
// userData resolves to ~/.config/lounge-music (not the dev default "Electron").
app.setName("lounge-music");

/**
 * Stage 2 shell: the YouTube Music window plus the integration layer.
 *
 * Privileged work stays in the main process. The page only ever sees the
 * whitelisted preload bridge; the integration core learns about playback from
 * standard `<video>` events forwarded by that bridge and about YouTube state
 * from CDP network traffic.
 */

const APP_ID = "com.loungemusic.app";
const MUSIC_URL = "https://music.youtube.com";
const CONFIG_FILE_NAME = "config.json";
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 800;
const MIN_WIDTH = 800;
const MIN_HEIGHT = 600;
const GEOMETRY_DEBOUNCE_MS = 400;
/** Env flags (documented in the README section of the task, not user facing). */
const RECORD_FIXTURES_ENV = "LOUNGE_RECORD_FIXTURES";
const DEBUG_STATE_ENV = "LOUNGE_DEBUG_STATE";
const DEBUG_OVERLAY_WIDTH = 400;
const DEBUG_OVERLAY_HEIGHT = 560;

// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
const DEBUG_OVERLAY_PATH = path.join(__dirname, "../renderer/debug/index.html");

let activeCore: IntegrationCore | undefined;
let configStore: ConfigStore | undefined;
let pluginRuntime: ReturnType<typeof createMusicPluginRuntime> | undefined;
let shuttingDown = false;

/** Only same-origin music.youtube.com targets are ever loaded on request. */
const toMusicUrl = (candidate: string): string | undefined => {
  try {
    const url = new URL(candidate);
    return url.origin === MUSIC_URL ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

const loadInWindow = async (
  window: BrowserWindow,
  url: string
): Promise<void> => {
  try {
    await window.loadURL(url);
  } catch (error: unknown) {
    console.error("[lounge-music] failed to load", url, error);
  }
};

const debounce = (task: () => void, delayMs: number): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = undefined;
      task();
    }, delayMs);
  };
};

const windowOptionsFrom = (
  state: WindowState
): Pick<BrowserWindowConstructorOptions, "height" | "width" | "x" | "y"> => {
  const width = Math.max(MIN_WIDTH, state.width ?? DEFAULT_WIDTH);
  const height = Math.max(MIN_HEIGHT, state.height ?? DEFAULT_HEIGHT);
  if (
    Number.isInteger(state.x) &&
    Number.isInteger(state.y) &&
    state.x !== undefined &&
    state.y !== undefined
  ) {
    return { height, width, x: state.x, y: state.y };
  }
  return { height, width };
};

const createMainWindow = (geometry: WindowState): BrowserWindow => {
  const window = new BrowserWindow({
    ...windowOptionsFrom(geometry),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    autoHideMenuBar: true,
    backgroundColor: "#030303",
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      // Hard security baseline: no Node in the page, isolated world for the
      // bridge, renderer fully sandboxed. Do not relax these.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  // Popups are denied by default; same-origin music.youtube.com navigations are
  // steered into this window instead of an unmanaged BrowserWindow.
  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = toMusicUrl(url);
    if (target) {
      void loadInWindow(window, target);
    }
    return { action: "deny" };
  });

  window.once("ready-to-show", () => {
    if (geometry.maximized === true) {
      window.maximize();
    }
    window.show();
  });

  return window;
};

/**
 * Temporary PoC monitor: a local page (our own code) fed by the same preload
 * bridge. It never loads remote content and keeps the sandbox baseline.
 */
const createDebugOverlay = async (): Promise<BrowserWindow> => {
  const overlay = new BrowserWindow({
    width: DEBUG_OVERLAY_WIDTH,
    height: DEBUG_OVERLAY_HEIGHT,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: "#101014",
    title: "Lounge state",
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    await overlay.loadFile(DEBUG_OVERLAY_PATH);
  } catch (error: unknown) {
    console.error("[lounge-music] debug overlay failed to load", error);
  }

  return overlay;
};

const sendSnapshot = (
  bridge: MainBridge<LoungeChannels>,
  target: BrowserWindow,
  state: LoungeState
): void => {
  if (target.isDestroyed() || target.webContents.isDestroyed()) {
    return;
  }
  const result = bridge.send(
    target.webContents,
    "state-snapshot",
    toStateSnapshot(state)
  );
  if (!result.ok) {
    console.warn(
      "[lounge-music] state snapshot rejected",
      result.error.code,
      result.error.message
    );
  }
};

const broadcastSnapshot = (
  bridge: MainBridge<LoungeChannels>,
  state: LoungeState
): void => {
  for (const target of BrowserWindow.getAllWindows()) {
    sendSnapshot(bridge, target, state);
  }
};

const persistWindowState = (
  window: BrowserWindow,
  store: ConfigStore
): void => {
  if (window.isDestroyed()) {
    return;
  }
  const state: WindowState = {
    ...window.getBounds(),
    maximized: window.isMaximized(),
  };
  try {
    store.set("window", state);
  } catch (error: unknown) {
    console.warn("[lounge-music] could not persist window geometry", error);
  }
};

const persistVolume = (volume: number): void => {
  try {
    configStore?.set("volume", volume);
  } catch (error: unknown) {
    console.warn("[lounge-music] could not persist volume", error);
  }
};

/**
 * Fixture mode reuses the core's interceptor instead of attaching a second one:
 * the interceptor supports many sinks, while a second CDP attach on the same
 * target throws and detaching either instance would break the other.
 */
const startFixtureRecording = (
  core: IntegrationCore,
  directory: string | undefined
): void => {
  if (!directory) {
    return;
  }
  const sink = createFixtureSink({ directory });
  core.interceptor.onRequest((event) => {
    // Heartbeats have no response body, so they are captured on the way out.
    if (event.endpoint === "heartbeat") {
      sink.record({
        endpoint: event.endpoint,
        requestJson: event.requestJson,
        url: event.url,
      });
    }
  });
  core.interceptor.onResponse((event) => {
    sink.record({
      endpoint: event.endpoint,
      requestJson: event.requestJson,
      responseJson: event.responseJson,
      url: event.url,
    });
  });
  console.info(`[lounge-music] recording fixtures into ${directory}`);
};

const bootstrap = async (): Promise<void> => {
  try {
    await app.whenReady();

    configStore = await createConfigStore({
      directory: app.getPath("userData"),
      fileName: CONFIG_FILE_NAME,
    });

    const videoEvents = createVideoEventBus();
    const mainWindow = createMainWindow(configStore.get("window") ?? {});

    const core = createIntegrationCore({
      videoEvents: videoEvents.source,
      webContentsLike: toWebContentsLike(mainWindow.webContents),
    });
    activeCore = core;

    const bridge = createMainBridge(ipcMain, loungeChannels, {
      "video-event": (payload: VideoEvent) => {
        videoEvents.publish(toCoreVideoEvent(payload));
        if (payload.type === "volumechange" && payload.volume !== undefined) {
          persistVolume(payload.volume);
        }
      },
      "video-health": (payload: VideoHealth) => {
        // The core exposes no hook-health setter; the store's `update` seam is
        // the documented writer path.
        core.store.update({
          videoHookHealth: {
            hooked: payload.hooked,
            lastEventAt: payload.hooked
              ? Date.now()
              : core.store.get().videoHookHealth.lastEventAt,
          },
        });
      },
      "plugin-command": (payload: PluginCommand) => {
        // Panels only exist while their plugin is enabled, so a command with no
        // runtime is a bug worth rejecting rather than swallowing.
        const runtime = pluginRuntime;
        if (runtime === undefined) {
          throw new Error("the plugin runtime is not running");
        }
        runtime.dispatchPanelCommand(payload);
      },
    });

    core.store.subscribe((state) => {
      broadcastSnapshot(bridge, state);
    });
    broadcastSnapshot(bridge, core.store.get());

    const persist = debounce(() => {
      if (configStore) {
        persistWindowState(mainWindow, configStore);
      }
    }, GEOMETRY_DEBOUNCE_MS);
    mainWindow.on("resize", persist);
    mainWindow.on("move", persist);
    mainWindow.on("close", () => {
      if (configStore) {
        persistWindowState(mainWindow, configStore);
      }
    });

    startFixtureRecording(core, process.env[RECORD_FIXTURES_ENV]);

    await loadInWindow(mainWindow, MUSIC_URL);

    // Plugins come up last: an enabled component reads live state and may open
    // an overlay, so the core and the page must already exist.
    const runtime = createMusicPluginRuntime({
      configStore,
      stateStore: core.store,
    });
    pluginRuntime = runtime;
    await enablePersistedPlugins(runtime, configStore);

    if (process.env[DEBUG_STATE_ENV] === "1") {
      const overlay = await createDebugOverlay();
      sendSnapshot(bridge, overlay, core.store.get());
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void loadInWindow(
          createMainWindow(configStore?.get("window") ?? {}),
          MUSIC_URL
        );
      }
    });
  } catch (error: unknown) {
    console.error("[lounge-music] startup failed", error);
  }
};

/** Idempotent: stops plugins, the integration core and flushes the config store. */
const shutdown = async (): Promise<void> => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  if (pluginRuntime !== undefined) {
    disposePluginRuntime(pluginRuntime);
    pluginRuntime = undefined;
  }
  try {
    activeCore?.stop();
  } catch (error: unknown) {
    console.error("[lounge-music] core shutdown failed", error);
  }
  try {
    await configStore?.dispose();
  } catch (error: unknown) {
    console.error("[lounge-music] config flush failed", error);
  }
  app.quit();
};

app.setAppUserModelId(APP_ID);
Menu.setApplicationMenu(null);

void bootstrap();

app.on("before-quit", (event) => {
  if (shuttingDown) {
    return;
  }
  event.preventDefault();
  void shutdown();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
