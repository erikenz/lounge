import path from "node:path";

import { createIntegrationCore } from "@lounge/core";
import type { IntegrationCore } from "@lounge/core";
import { getLanguage, resolveLanguage, setLanguage, t } from "@lounge/i18n";
import { createMainBridge } from "@lounge/ipc";
import type {
  IpcInvokeEvent,
  MainBridge,
  PluginCommand,
  SettingsCommand,
  ThemeState,
  UpdateCommand,
  UpdateToastCommand,
  VideoEvent,
  VideoHealth,
} from "@lounge/ipc";
import type {
  DialogMessageOptions,
  DialogsSeam,
  WebExtensionSeam,
} from "@lounge/plugin-kit";
import { buildAppMenuTemplate } from "@lounge/shell/app-menu";
import { toWebContentsLike } from "@lounge/shell/cdp-adapter";
import {
  buildContextMenuTemplate,
  togglePictureInPicture,
} from "@lounge/shell/context-menu";
import { isMacAppSigned } from "@lounge/shell/mac-signing";
import { isPermissionGranted } from "@lounge/shell/permissions";
import { createPushService } from "@lounge/shell/push-service";
import { resolveRemoteDebuggingPlan } from "@lounge/shell/remote-debugging";
import { createPageResumeBinder, resumeStartupUrl } from "@lounge/shell/resume";
import type { ResumeWindowSeam } from "@lounge/shell/resume";
import { settingsShortcutAction } from "@lounge/shell/settings-shortcut";
import {
  createSmokeRun,
  SMOKE_DEADLINE_MS,
  SMOKE_GRACE_MS,
  SMOKE_REPORT_PREFIX,
} from "@lounge/shell/smoke";
import type { SmokeRun } from "@lounge/shell/smoke";
import { toStateSnapshot } from "@lounge/shell/state-snapshot";
import { createUpdateController } from "@lounge/shell/updater";
import type { UpdateController } from "@lounge/shell/updater";
import { createVideoEventBus } from "@lounge/shell/video-event-bus";
import { toCoreVideoEvent } from "@lounge/shell/video-event-map";
import { clampWindowOptionsToWorkArea } from "@lounge/shell/window-bounds";
import {
  createConfigStore,
  DEFAULT_CHECK_ON_START,
  DEFAULT_CUSTOM_THEME,
  DEFAULT_MENU_AUTO_HIDE,
  DEFAULT_RESUME_ON_START,
  DEFAULT_THEME_MODE,
} from "@lounge/store";
import type { ConfigStore, WindowState } from "@lounge/store";
import { DEFAULT_THEME_STATE, effectiveThemeState } from "@lounge/ui/theme";
import { readThemeFile, watchThemeFile } from "@lounge/ui/theme-file";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
} from "electron";

import { watchChannels } from "../shared/channels";
import type {
  PluginPageEvent,
  PluginPageRequest,
  WatchAppCommand,
  WatchAppState,
  WatchChannels,
  WatchSubscriptionCommand,
} from "../shared/channels";
import { isSignInUrl } from "../shared/sign-in-origin";
import {
  isYouTubeHomeUrl,
  isYouTubeUrl,
  YOUTUBE_ORIGIN,
} from "../shared/youtube-origin";
import {
  aboutDialogOptions,
  OPEN_REPOSITORY_BUTTON,
  OPEN_SPONSORBLOCK_BUTTON,
  SPONSOR_BLOCK_REPOSITORY,
} from "./app/about";
import type { AboutInfo } from "./app/about";
import { createAppWindow } from "./app/app-window";
import { mayNavigate } from "./app/navigation-policy";
import {
  createWindowGeometryBinder,
  MIN_HEIGHT,
  MIN_WIDTH,
  windowOptionsFrom,
} from "./app/window-state";
import { loadInto, unloadFrom } from "./extensions/web-extension";
import { withSenderPolicy } from "./ipc/ipc-senders";
import { createSnapshotSubscriptions } from "./ipc/snapshot-subscriptions";
import {
  isWatchWindowTarget,
  selectSnapshotTargets,
} from "./ipc/snapshot-targets";
import { isTransportTarget, sendTransportCommand } from "./ipc/transport";
import { ensurePageUi, resetPageUi } from "./page/page-ui";
import { injectSettingsPage } from "./page/settings-page";
import { ingestInitialPlayer } from "./playback/initial-player";
import { startMpris } from "./playback/mpris";
import type { MprisService } from "./playback/mpris";
import {
  createWatchPluginRuntime,
  disposePluginRuntime,
  enablePersistedPlugins,
} from "./plugins/plugins";
import { sendPlaybackCommand } from "./plugins/seams";

// NOTE on window positioning: on native Wayland, Electron cannot position,
// move or resize windows (xdg-shell has no global coordinates). Remembered
// geometry therefore activates only where the platform allows it.

// App identity on Linux: the XDG app_id (Wayland) / WM_CLASS (X11) desktop
// window rules key on. Must run before `app` is ready and match the installed
// .desktop file.
if (app === undefined) {
  console.error(
    "Lounge Watch must start under Electron, but ELECTRON_RUN_AS_NODE is set in this shell.\n" +
      "Unset it and retry: env -u ELECTRON_RUN_AS_NODE pnpm -F lounge-watch dev"
  );
  process.exit(1);
}
app.setDesktopName("com.loungewatch.app");
// userData resolves to ~/.config/lounge-watch (not the dev default "Electron").
app.setName("lounge-watch");

/**
 * Lounge Watch shell: the YouTube window plus the integration layer.
 *
 * Privileged work stays in the main process. The page only sees the
 * whitelisted preload bridge; the integration core learns about video state
 * from standard `<video>` events forwarded by that bridge and about YouTube
 * facts from CDP network traffic.
 */

const APP_ID = "com.loungewatch.app";
const CONFIG_FILE_NAME = "config.json";
const APP_NAME = "Lounge Watch";
const REPOSITORY_URL = "https://github.com/erikenz/lounge";
/** Window icon (Linux/Windows; macOS uses the bundled .icns). */
const APP_ICON_PATH = app.isPackaged
  ? path.join(process.resourcesPath, "icon.png")
  : path.join(app.getAppPath(), "assets/icon.png");
const FORCE_EXIT_TIMEOUT_MS = 4000;
const DEBUG_STATE_ENV = "LOUNGE_DEBUG_STATE";
const DEBUG_MENU_ENV = "LOUNGE_DEBUG_MENU";
const SETTINGS_ENV = "LOUNGE_SETTINGS";
const FAKE_UPDATE_ENV = "LOUNGE_FAKE_UPDATE";
const SMOKE_ENV = "LOUNGE_SMOKE";
const REMOTE_DEBUGGING_PORT_ENV = "LOUNGE_REMOTE_DEBUGGING_PORT";
const REMOTE_DEBUGGING_ENV = "LOUNGE_REMOTE_DEBUGGING";
const USER_DATA_ENV = "LOUNGE_USER_DATA";

/** Development-only env switch lookup; packaged builds ignore it. */
const devEnv = (name: string): string | undefined =>
  app.isPackaged ? undefined : process.env[name];

const userDataOverride = devEnv(USER_DATA_ENV);
if (userDataOverride !== undefined) {
  const resolved = path.resolve(userDataOverride);
  app.setPath("userData", resolved);
  console.info(`[lounge-watch] userData redirected to ${resolved}`);
}

// One process owns the session, config store and SQLite mirror. A second launch
// focuses the existing window instead of racing those writes (and the updater's
// installer replacement on Windows).
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  console.info("[lounge-watch] another instance is already running");
  app.quit();
}

try {
  const debuggingPlan = resolveRemoteDebuggingPlan({
    enabled: process.env[REMOTE_DEBUGGING_ENV],
    isPackaged: app.isPackaged,
    port: process.env[REMOTE_DEBUGGING_PORT_ENV],
  });
  if (debuggingPlan !== undefined) {
    app.commandLine.appendSwitch(
      "remote-debugging-port",
      String(debuggingPlan.port)
    );
    app.commandLine.appendSwitch("remote-allow-origins", "*");
    console.info(
      `[lounge-watch] remote debugging on ${debuggingPlan.connectUrl} (the app's own interceptor stays attached; wait for Chromium's "DevTools listening" line)`
    );
  }
} catch (error: unknown) {
  console.error(
    "[lounge-watch]",
    error instanceof Error ? error.message : error
  );
}

const smokeEnabled = process.env[SMOKE_ENV] === "1";

const DEBUG_OVERLAY_WIDTH = 400;
const DEBUG_OVERLAY_HEIGHT = 420;

// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
const RENDERER_ROOT = path.join(__dirname, "../renderer");
const DEBUG_OVERLAY_PATH = path.join(RENDERER_ROOT, "debug/index.html");

let activeCore: IntegrationCore | undefined;
let activeBridge: MainBridge<WatchChannels> | undefined;
let configStore: ConfigStore | undefined;
/** The update controller; created once the config store exists. */
let updates: UpdateController | undefined;
let themeState: ThemeState = DEFAULT_THEME_STATE;
let themeFileState: ThemeState = DEFAULT_THEME_STATE;
let stopThemeWatch: (() => void) | undefined;
let pluginRuntime: ReturnType<typeof createWatchPluginRuntime> | undefined;
/** The exported MPRIS player; undefined when the session bus is unavailable. */
let mprisService: MprisService | undefined;
/** The watch window, for menu entries and MPRIS's raise action. */
let watchWindow: BrowserWindow | undefined;
let shuttingDown = false;
/** A second launch arrived before bootstrap finished wiring the first window. */
let pendingFocusRequest = false;
let smokeRun: SmokeRun | undefined;

/** The page-world settings bundle injection for the current watch document. */
const settingsPageInjections = new WeakMap<object, Promise<boolean>>();

const videoEvents = createVideoEventBus();

const warnTheme = (message: string): void => {
  console.warn("[lounge-watch] theme", message);
};

/** Persisted appearance preferences, read from the shared config store. */
const currentAppearance = (): {
  readonly customTheme: boolean;
  readonly mode: "system" | "dark" | "light";
} => ({
  customTheme:
    configStore?.get("appearance.customTheme") ?? DEFAULT_CUSTOM_THEME,
  mode: configStore?.get("appearance.mode") ?? DEFAULT_THEME_MODE,
});

/** Applies the appearance preference to Electron and recomputes the pushed theme. */
const applyThemeAppearance = (): void => {
  const appearance = currentAppearance();
  const usesCustomFile =
    appearance.customTheme && themeFileState.source === "file";
  // A custom theme supplies its own mode; otherwise the preference drives
  // native chrome so System can keep following OS changes.
  nativeTheme.themeSource = usesCustomFile
    ? themeFileState.mode
    : appearance.mode;
  themeState = effectiveThemeState(themeFileState, {
    customTheme: appearance.customTheme,
    mode: appearance.mode,
    systemDark: nativeTheme.shouldUseDarkColors,
  });
};

/** Follows OS light/dark changes only while the preference is System. */
const onNativeThemeUpdated = (): void => {
  if (currentAppearance().mode !== "system") {
    return;
  }
  applyThemeAppearance();
  pushService.push("theme-state");
};

const pushService = createPushService<WatchChannels>({
  bridge: () => activeBridge,
  warn: (channel, code, message) => {
    console.warn("[lounge-watch] push rejected", channel, code, message);
  },
  windows: () => BrowserWindow.getAllWindows(),
});

const subscriptions = createSnapshotSubscriptions({
  prime: (sender) => {
    const window = BrowserWindow.getAllWindows().find(
      (candidate) => candidate.webContents === sender
    );
    if (window !== undefined) {
      pushService.pushTo(window, "state-snapshot");
    }
  },
  rendererRoot: RENDERER_ROOT,
});

pushService.register("state-snapshot", {
  payload: () => {
    const core = activeCore;
    return core === undefined ? undefined : toStateSnapshot(core.store.get());
  },
  select: (windows) =>
    selectSnapshotTargets(windows, RENDERER_ROOT).filter((window) =>
      subscriptions.subscribed(window.webContents)
    ),
});

pushService.register("plugin-state", {
  payload: () => pluginRuntime?.pluginState(),
  primeOnLoad: true,
  select: (windows) => windows.filter((window) => isWatchWindowTarget(window)),
});

pushService.register("settings-dialog", {
  payload: () => ({ action: "open" as const }),
  select: (windows) => windows.filter((window) => isWatchWindowTarget(window)),
});

pushService.register("update-state", {
  payload: () => updates?.state(),
  primeOnLoad: true,
  select: (windows) => selectSnapshotTargets(windows, RENDERER_ROOT),
});

pushService.register("app-state", {
  payload: (): WatchAppState => ({
    customTheme: currentAppearance().customTheme,
    isMac: process.platform === "darwin",
    language: getLanguage(),
    menuAutoHide: configStore?.get("menu.autoHide") ?? DEFAULT_MENU_AUTO_HIDE,
    resumeOnStart:
      configStore?.get("resume.enabled") ?? DEFAULT_RESUME_ON_START,
    themeMode: currentAppearance().mode,
  }),
  primeOnLoad: true,
  select: (windows) => windows.filter((window) => isWatchWindowTarget(window)),
});

pushService.register("theme-state", {
  payload: () => themeState,
  primeOnLoad: true,
  select: (windows) => selectSnapshotTargets(windows, RENDERER_ROOT),
});

/** A target URL the watch window may steer into itself. */
const toSteerableUrl = (candidate: string): string | undefined => {
  if (isYouTubeUrl(candidate) || isSignInUrl(candidate)) {
    return candidate;
  }
  return undefined;
};

const loadInWindow = async (
  window: BrowserWindow,
  url: string
): Promise<void> => {
  try {
    await window.loadURL(url);
  } catch (error: unknown) {
    console.error("[lounge-watch] failed to load", url, error);
  }
};

/** Sends the watch window back to YouTube's home page. */
const steerBackToYouTube = (): void => {
  const window = watchWindow;
  if (window === undefined || window.isDestroyed()) {
    return;
  }
  void loadInWindow(window, YOUTUBE_ORIGIN);
};

/** Where the watch window opens: the saved page when resume is on, else home. */
const watchStartupUrl = (): string =>
  resumeStartupUrl(configStore?.get("resume"), isYouTubeUrl, YOUTUBE_ORIGIN);

const applyMenuAutoHide = (
  window: BrowserWindow | undefined,
  autoHide: boolean
): void => {
  if (window === undefined || window.isDestroyed()) {
    return;
  }
  // macOS owns the global menu bar; auto-hide is a Windows/Linux window option.
  if (process.platform === "darwin") {
    return;
  }
  window.setAutoHideMenuBar(autoHide);
  window.setMenuBarVisibility(!autoHide);
};

const createMainWindow = (
  geometry: WindowState,
  menuAutoHide: boolean
): BrowserWindow => {
  const saved = windowOptionsFrom(geometry);
  const workArea =
    saved.x === undefined || saved.y === undefined
      ? screen.getPrimaryDisplay().workArea
      : screen.getDisplayMatching({
          height: saved.height,
          width: saved.width,
          x: saved.x,
          y: saved.y,
        }).workArea;
  const bounds = clampWindowOptionsToWorkArea(saved, workArea);
  const window = createAppWindow("watch", {
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    autoHideMenuBar: menuAutoHide && process.platform !== "darwin",
    backgroundColor: "#030303",
    icon: APP_ICON_PATH,
    show: false,
    title: APP_NAME,
  });

  // Overlay panels are auxiliary windows: closing the main window closes them
  // too, so Windows/Linux quit normally instead of lingering with only a panel
  // and macOS activate can recreate the main window.
  window.on("closed", () => {
    for (const candidate of BrowserWindow.getAllWindows()) {
      if (candidate === window || candidate.isDestroyed()) {
        continue;
      }
      candidate.close();
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = toSteerableUrl(url);
    if (target !== undefined) {
      void loadInWindow(window, target);
      return { action: "deny" };
    }
    if (/^https?:/u.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event) => {
    if (mayNavigate(window.webContents.getURL(), event.url)) {
      return;
    }
    event.preventDefault();
    console.warn("[lounge-watch] blocked navigation to", event.url);
  });

  window.webContents.on("will-redirect", (event) => {
    if (!event.isMainFrame) {
      return;
    }
    if (mayNavigate(window.webContents.getURL(), event.url)) {
      return;
    }
    event.preventDefault();
    console.warn("[lounge-watch] blocked redirect to", event.url);
  });

  window.webContents.on("will-prevent-unload", (event) => {
    if (!shuttingDown) {
      return;
    }
    console.info("[lounge-watch] ignoring page unload veto during shutdown");
    event.preventDefault();
  });

  window.webContents.on(
    "did-start-navigation",
    (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        resetPageUi(window.webContents);
        settingsPageInjections.delete(window.webContents);
      }
    }
  );

  window.webContents.on("did-finish-load", () => {
    if (!isYouTubeUrl(window.webContents.getURL())) {
      return;
    }
    // A new document needs its own page-world UI runtime and settings
    // component; SPA route changes keep the existing document and its
    // subscriptions.
    resetPageUi(window.webContents);
    settingsPageInjections.delete(window.webContents);
    void injectSettingsPageInto(window).then(() => {
      for (const channel of ["app-state", "update-state"] as const) {
        pushService.push(channel);
      }
      return true;
    });
  });

  // The page's native right-click menu is built on every popup from the
  // click's own params and the app's identity; plugins and their panels stay in
  // the settings dialog.
  window.webContents.on("context-menu", (_event, params) => {
    const menu = Menu.buildFromTemplate(
      buildContextMenuTemplate({
        backToApp: steerBackToYouTube,
        backToAppEnabled: !isYouTubeHomeUrl(window.webContents.getURL()),
        backToAppId: "context-back-to-youtube",
        backToAppLabel: t("context.backToYouTube"),
        copyImageAt: (x, y) => {
          window.webContents.copyImageAt(x, y);
        },
        copyText: (text) => {
          void clipboard.writeText(text).catch(() => null);
        },
        openExternal: (url) => {
          void shell.openExternal(url);
        },
        openSettings: openSettingsDialog,
        params,
        saveUrl: (url) => {
          window.webContents.downloadURL(url);
        },
        togglePictureInPicture: () => {
          togglePictureInPicture(window.webContents);
        },
        translate: t,
      })
    );
    menu.popup({ frame: params.frame ?? undefined, window });
  });

  window.once("ready-to-show", () => {
    if (geometry.maximized === true) {
      window.maximize();
    }
    window.show();
  });

  // Every page sets its own title ("YouTube"); keep the window titled after the app.
  window.on("page-title-updated", (event) => {
    event.preventDefault();
    window.setTitle(APP_NAME);
  });

  return window;
};

/** Local debug state overlay, fed by the same preload bridge. */
const createDebugOverlay = async (): Promise<BrowserWindow> => {
  const overlay = createAppWindow("debug-overlay", {
    width: DEBUG_OVERLAY_WIDTH,
    height: DEBUG_OVERLAY_HEIGHT,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: "#101014",
    title: "Lounge Watch state",
  });
  overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    await overlay.loadFile(DEBUG_OVERLAY_PATH);
  } catch (error: unknown) {
    console.error("[lounge-watch] debug overlay failed to load", error);
  }
  return overlay;
};

const aboutInfo = (): AboutInfo => ({
  name: APP_NAME,
  repository: REPOSITORY_URL,
  version: app.getVersion(),
});

const showAboutDialog = async (): Promise<void> => {
  const { response } = await dialog.showMessageBox(
    aboutDialogOptions(aboutInfo())
  );
  if (response === OPEN_REPOSITORY_BUTTON) {
    await shell.openExternal(REPOSITORY_URL);
  } else if (response === OPEN_SPONSORBLOCK_BUTTON) {
    await shell.openExternal(SPONSOR_BLOCK_REPOSITORY);
  }
};

const refreshAppMenu = (): void => {
  const updateState = updates?.state();
  let updateVersion: string | undefined;
  if (
    updateState !== undefined &&
    updateState.release !== null &&
    (updateState.status === "available" || updateState.status === "error")
  ) {
    updateVersion = updateState.release.version;
  }

  const menu = Menu.buildFromTemplate(
    buildAppMenuTemplate({
      appName: APP_NAME,
      backToApp: steerBackToYouTube,
      backToAppId: "back-to-youtube",
      backToAppLabel: t("menu.backToYouTube"),
      debugEntries: !app.isPackaged || process.env[DEBUG_MENU_ENV] === "1",
      isMac: process.platform === "darwin",
      installUpdate: () => {
        updates?.downloadAndInstall();
      },
      openSettings: () => {
        openSettingsDialog();
      },
      showAbout: () => {
        void showAboutDialog();
      },
      translate: t,
      updateVersion,
    })
  );
  Menu.setApplicationMenu(menu);
};

/**
 * Injects the page UI runtime and settings bundle once per watch document and
 * remembers the in-flight promise, so opening settings while the page is
 * loading waits for the component to be installed before main pushes its open
 * command.
 */
const injectSettingsPageInto = (window: BrowserWindow): Promise<boolean> => {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return Promise.resolve(false);
  }
  const contents = window.webContents;
  const existing = settingsPageInjections.get(contents);
  if (existing !== undefined) {
    return existing;
  }
  const pending = ensurePageUi(contents).then(async (ready) => {
    if (!ready) {
      return false;
    }
    return await injectSettingsPage(contents);
  });
  settingsPageInjections.set(contents, pending);
  return pending;
};

const pushSettingsDialogState = (): void => {
  for (const channel of [
    "app-state",
    "plugin-state",
    "update-state",
    "settings-dialog",
  ] as const) {
    pushService.push(channel);
  }
};

/** Tells the watch page's injected settings dialog to open. */
const openSettingsDialog = (): void => {
  const window = watchWindow;
  if (
    window === undefined ||
    window.isDestroyed() ||
    window.webContents.isDestroyed()
  ) {
    return;
  }
  // The component subscribes through `window.lounge`; wait until its bundle
  // has run, then push the current state and the open command together.
  void injectSettingsPageInto(window).finally(pushSettingsDialogState);
};

const openEnvironmentWindows = async (): Promise<void> => {
  if (process.env[DEBUG_STATE_ENV] === "1") {
    await createDebugOverlay();
    pushService.push("state-snapshot");
  }
  if (process.env[SETTINGS_ENV] === "1") {
    openSettingsDialog();
  }
};

/** Ctrl+, (Cmd+, on macOS) opens the settings dialog. */
const attachSettingsShortcut = (window: BrowserWindow): void => {
  window.webContents.on("before-input-event", (event, input) => {
    const action = settingsShortcutAction(input, process.platform === "darwin");
    if (action === "ignore") {
      return;
    }
    if (action === "open-prevented") {
      event.preventDefault();
    }
    openSettingsDialog();
  });
};

const geometryBinder = createWindowGeometryBinder(() => configStore);

/**
 * Remembers the watch page for the next start while the resume option is on.
 *
 * Only URLs on the YouTube origin are saved; sign-in and error pages pass an
 * origin rule that never matches, so they can never become the startup URL.
 */
const pageResume = createPageResumeBinder(
  {
    enabled: () => configStore?.get("resume.enabled") === true,
    saveUrl: (url) => {
      try {
        configStore?.set("resume.lastUrl", url);
      } catch (error: unknown) {
        console.warn("[lounge-watch] could not persist the last page", error);
      }
    },
  },
  isYouTubeUrl
);

/** The BrowserWindow seam the shared page-resume binder is driven through. */
const resumeWindowSeam = (window: BrowserWindow): ResumeWindowSeam => ({
  currentUrl: () =>
    window.isDestroyed() || window.webContents.isDestroyed()
      ? undefined
      : window.webContents.getURL(),
  onClose: (listener) => {
    window.on("close", listener);
  },
  onNavigate: (listener) => {
    window.webContents.on("did-navigate", (_event, url) => {
      listener(url);
    });
    window.webContents.on(
      "did-navigate-in-page",
      (_event, url, isMainFrame) => {
        if (isMainFrame) {
          listener(url);
        }
      }
    );
  },
});

const bindPageResume = (window: BrowserWindow): void => {
  pageResume.bind(resumeWindowSeam(window));
};

const attachInitialPlayerIngest = (
  window: BrowserWindow,
  core: IntegrationCore
): void => {
  window.webContents.on("did-finish-load", () => {
    void ingestInitialPlayer(window.webContents, core);
  });
};

const attachCoreToWindow = (window: BrowserWindow): IntegrationCore => {
  const core = createIntegrationCore({
    videoEvents: videoEvents.source,
    webContentsLike: toWebContentsLike(window.webContents),
    intercept: true,
  });
  const previous = activeCore;
  activeCore = core;

  attachInitialPlayerIngest(window, core);

  const bridge = activeBridge;
  if (bridge !== undefined) {
    core.store.subscribe(() => {
      pushService.push("state-snapshot");
    });
    pushService.push("state-snapshot");
  }

  if (previous !== undefined) {
    try {
      previous.stop();
    } catch (error: unknown) {
      console.warn("[lounge-watch] old core shutdown failed", error);
    }
  }

  return core;
};

const raiseMainWindow = (window: BrowserWindow): void => {
  if (window.isDestroyed()) {
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();
};

/** Opens a fresh watch window after the previous one was closed (macOS activate
 * or a second launch). Re-points the live core instead of rebuilding holders. */
const openMainWindow = (): void => {
  if (shuttingDown) {
    return;
  }
  const window = createMainWindow(
    configStore?.get("window") ?? {},
    configStore?.get("menu.autoHide") ?? DEFAULT_MENU_AUTO_HIDE
  );
  watchWindow = window;
  geometryBinder.bind(window);
  bindPageResume(window);
  attachSettingsShortcut(window);
  if (activeCore === undefined) {
    attachCoreToWindow(window);
  } else {
    activeCore.retarget(toWebContentsLike(window.webContents));
    attachInitialPlayerIngest(window, activeCore);
  }
  void loadInWindow(window, watchStartupUrl());
};

/** Focuses the main window when it exists, otherwise recreates it. */
const focusOrCreateMainWindow = (): void => {
  if (shuttingDown) {
    return;
  }
  const existing = watchWindow;
  if (existing !== undefined && !existing.isDestroyed()) {
    raiseMainWindow(existing);
    return;
  }
  if (activeBridge === undefined || configStore === undefined) {
    pendingFocusRequest = true;
    return;
  }
  openMainWindow();
};

const beginSmokeRun = (window: BrowserWindow): void => {
  const run = createSmokeRun();
  smokeRun = run;
  let finished = false;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  const finish = (): void => {
    if (finished) {
      return;
    }
    finished = true;
    graceTimer?.unref();
    const report = run.report();
    console.log(SMOKE_REPORT_PREFIX + JSON.stringify(report));
    app.exit(report.ok ? 0 : 1);
  };
  window.webContents.on("did-finish-load", () => {
    if (run.report().loaded) {
      return;
    }
    run.noteLoaded();
    graceTimer = setTimeout(finish, SMOKE_GRACE_MS);
  });
  window.webContents.on("console-message", (details) => {
    run.noteRendererConsole({
      level: details.level,
      lineNumber: details.lineNumber,
      message: details.message,
      sourceUrl: details.sourceId,
    });
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    run.noteRendererGone(details.reason);
  });
  process.on("uncaughtException", (error) => {
    run.noteMainError(error);
  });
  process.on("unhandledRejection", (reason) => {
    run.noteMainError(reason);
  });
  setTimeout(finish, SMOKE_DEADLINE_MS).unref();
};

const handleAppCommand = (payload: WatchAppCommand): void => {
  const store = configStore;
  if (store === undefined) {
    throw new Error("the config store is not running");
  }
  switch (payload.action) {
    case "set-menu-auto-hide": {
      store.set("menu.autoHide", payload.value);
      applyMenuAutoHide(watchWindow, payload.value);
      pushService.push("app-state");
      return;
    }
    case "set-resume-on-start": {
      if (payload.value) {
        store.set("resume.enabled", true);
        // The page already open is the one that should resume, even before
        // any further navigation.
        if (watchWindow !== undefined && !watchWindow.isDestroyed()) {
          pageResume.capture(resumeWindowSeam(watchWindow));
        }
      } else {
        // Turning the option off forgets the saved page instead of keeping a
        // stale URL around until it is re-enabled.
        store.set("resume", { enabled: false });
      }
      pushService.push("app-state");
      return;
    }
    case "set-custom-theme": {
      store.set("appearance.customTheme", payload.value);
      applyThemeAppearance();
      for (const channel of ["theme-state", "app-state"] as const) {
        pushService.push(channel);
      }
      return;
    }
    case "set-theme-mode": {
      store.set("appearance.mode", payload.value);
      applyThemeAppearance();
      for (const channel of ["theme-state", "app-state"] as const) {
        pushService.push(channel);
      }
      return;
    }
    case "set-language": {
      store.set("language", payload.value);
      setLanguage(payload.value);
      refreshAppMenu();
      // Plugin names/descriptions/settings labels are read through `t()` when
      // the snapshot is built, so a language change has to rebuild it too.
      for (const channel of ["app-state", "plugin-state"] as const) {
        pushService.push(channel);
      }
      return;
    }
    default: {
      payload satisfies never;
      throw new Error(`unknown app action: ${String(payload)}`);
    }
  }
};

const onUpdateStateChange = (): void => {
  refreshAppMenu();
  pushService.push("update-state");
};

const createUpdates = (store: ConfigStore): UpdateController => {
  const fakeUpdateVersion = process.env[FAKE_UPDATE_ENV];
  return createUpdateController({
    currentVersion: app.getVersion(),
    fakeUpdateVersion:
      fakeUpdateVersion === undefined || fakeUpdateVersion === ""
        ? undefined
        : fakeUpdateVersion,
    isCheckOnStart: () =>
      store.get("updates.checkOnStart") ?? DEFAULT_CHECK_ON_START,
    logTag: "lounge-watch",
    macSigned:
      process.platform === "darwin" && app.isPackaged
        ? isMacAppSigned()
        : undefined,
    onChange: onUpdateStateChange,
    openExternal: async (url) => {
      await shell.openExternal(url);
    },
    persistCheckOnStart: (enabled) => {
      try {
        store.set("updates.checkOnStart", enabled);
      } catch (error: unknown) {
        console.warn(
          "[lounge-watch] could not persist the update setting",
          error
        );
      }
    },
    repositoryUrl: REPOSITORY_URL,
  });
};

const handleUpdateCommand = (payload: UpdateCommand): void => {
  const controller = updates;
  if (controller === undefined) {
    throw new Error("the update controller is not running");
  }
  switch (payload.action) {
    case "check": {
      controller.check();
      return;
    }
    case "install": {
      controller.downloadAndInstall();
      return;
    }
    case "open-releases": {
      controller.openReleases();
      return;
    }
    case "set-check-on-start": {
      controller.setCheckOnStart(payload.value);
      return;
    }
    default: {
      payload satisfies never;
    }
  }
};

const handleUpdateToastCommand = (payload: UpdateToastCommand): void => {
  const controller = updates;
  if (controller === undefined) {
    throw new Error("the update controller is not running");
  }
  switch (payload.action) {
    case "install": {
      controller.downloadAndInstall();
      break;
    }
    case "changelog": {
      controller.openChangelog();
      break;
    }
    default: {
      payload satisfies never;
    }
  }
};

const bootstrap = async (): Promise<void> => {
  try {
    await app.whenReady();

    const themeFile = path.join(app.getPath("userData"), "theme.json");
    themeFileState = readThemeFile(themeFile, { warn: warnTheme });
    themeState = themeFileState;
    stopThemeWatch = watchThemeFile(
      themeFile,
      (next) => {
        themeFileState = next;
        applyThemeAppearance();
        pushService.push("theme-state");
      },
      { initial: themeFileState, warn: warnTheme }
    );

    session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
      isPermissionGranted(permission)
    );
    session.defaultSession.setPermissionRequestHandler(
      // Electron answers through a callback; there is no promise to await.
      // oxlint-disable-next-line prefer-await-to-callbacks
      (_contents, permission, callback) => {
        // oxlint-disable-next-line prefer-await-to-callbacks
        callback(isPermissionGranted(permission));
      }
    );

    const store = await createConfigStore({
      directory: app.getPath("userData"),
      fileName: CONFIG_FILE_NAME,
    });
    configStore = store;
    applyThemeAppearance();
    nativeTheme.on("updated", onNativeThemeUpdated);

    const language = resolveLanguage(store.get("language"));
    setLanguage(language);
    if (language !== store.get("language")) {
      store.set("language", language);
    }

    const storedVolume = store.get("volume");

    const mainWindow = createMainWindow(
      store.get("window") ?? {},
      store.get("menu.autoHide") ?? DEFAULT_MENU_AUTO_HIDE
    );
    watchWindow = mainWindow;

    if (smokeEnabled) {
      beginSmokeRun(mainWindow);
    }

    updates = createUpdates(store);

    const bridge = createMainBridge(
      withSenderPolicy(ipcMain, { rendererRoot: RENDERER_ROOT }),
      watchChannels,
      {
        "video-event": (payload: VideoEvent) => {
          videoEvents.publish(toCoreVideoEvent(payload));
        },
        "video-health": (payload: VideoHealth) => {
          const core = activeCore;
          if (core === undefined) {
            throw new Error("the integration core is not running");
          }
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
          const runtime = pluginRuntime;
          if (runtime === undefined) {
            throw new Error("the plugin runtime is not running");
          }
          return runtime.dispatchPanelCommand(payload);
        },
        "settings-command": async (payload: SettingsCommand) => {
          const runtime = pluginRuntime;
          if (runtime === undefined) {
            throw new Error("the plugin runtime is not running");
          }
          await runtime.dispatchSettingsCommand(payload);
          pushService.push("plugin-state");
        },
        "app-command": handleAppCommand,
        "update-command": handleUpdateCommand,
        "update-toast-command": handleUpdateToastCommand,
        "plugin-page-request": (payload: PluginPageRequest) => {
          const runtime = pluginRuntime;
          if (runtime === undefined) {
            throw new Error("the plugin runtime is not running");
          }
          return runtime.dispatchPageRequest(payload);
        },
        "subscription-command": (
          payload: WatchSubscriptionCommand,
          event: IpcInvokeEvent
        ) => {
          subscriptions.apply(payload, event);
        },
      }
    );

    activeBridge = bridge;

    const core = attachCoreToWindow(mainWindow);
    attachSettingsShortcut(mainWindow);
    pushService.primeWindow(mainWindow, [
      "app-state",
      "plugin-state",
      "theme-state",
      "update-state",
    ]);
    app.on("browser-window-created", (_event, window) => {
      pushService.primeWindow(window);
    });
    geometryBinder.bind(mainWindow);
    bindPageResume(mainWindow);

    // Load the watch page before enabling plugins: page-injecting plugins
    // deliver their scripts through the app's inject seam, whose target is a
    // window already showing the watch origin.
    await loadInWindow(mainWindow, watchStartupUrl());

    const startFailures = new Map<string, string>();
    const sendPageEvent = (message: PluginPageEvent): void => {
      const targets = BrowserWindow.getAllWindows().filter((window) =>
        isWatchWindowTarget(window)
      );
      if (targets.length === 0) {
        return;
      }
      const result = bridge.sendAll(
        targets.map((window) => window.webContents),
        "plugin-page-event",
        message
      );
      if (!result.ok) {
        console.warn(
          "[lounge-watch] page event rejected",
          result.error.code,
          result.error.message
        );
      }
    };
    const reloadWatchPage = (): void => {
      const window = watchWindow;
      if (
        shuttingDown ||
        window === undefined ||
        window.isDestroyed() ||
        window.webContents.isDestroyed() ||
        window.webContents.isLoading() ||
        !isYouTubeUrl(window.webContents.getURL())
      ) {
        return;
      }
      window.webContents.reload();
    };
    const extensionDataDir =
      session.defaultSession.getStoragePath() ?? app.getPath("userData");
    const extensions: WebExtensionSeam = {
      load: async (spec) =>
        await loadInto(session.defaultSession, extensionDataDir, spec),
      reload: reloadWatchPage,
      unload: (extensionId) => unloadFrom(session.defaultSession, extensionId),
    };
    const dialogs: DialogsSeam = {
      message: async (options: DialogMessageOptions): Promise<number> => {
        const window = watchWindow;
        const box: Electron.MessageBoxOptions = {
          ...options,
          buttons: [...options.buttons],
        };
        const result =
          window !== undefined && !window.isDestroyed()
            ? await dialog.showMessageBox(window, box)
            : await dialog.showMessageBox(box);
        return result.response;
      },
      openExternal: async (url: string): Promise<void> => {
        if (/^https?:/u.test(url)) {
          await shell.openExternal(url);
        }
      },
    };
    const runtime = createWatchPluginRuntime({
      bridge,
      configStore: store,
      dialogs,
      extensions,
      preparePage: async (target) => {
        await ensurePageUi(target);
      },
      readCookies: async (url) =>
        await session.defaultSession.cookies
          .get({ url })
          .then((cookies) =>
            cookies.map(({ name, value }) => ({ name, value }))
          ),
      sendPageEvent,
      startFailures,
      stateStore: core.store,
      storedVolume,
    });
    pluginRuntime = runtime;
    await enablePersistedPlugins(runtime, store, startFailures);
    refreshAppMenu();
    updates.start();

    mprisService = await startMpris({
      hasTransportTarget: () =>
        BrowserWindow.getAllWindows().some((window) =>
          isTransportTarget(window)
        ),
      quit: () => {
        app.quit();
      },
      raise: () => {
        const window = watchWindow;
        if (window !== undefined) {
          raiseMainWindow(window);
        }
      },
      sendPlayback: sendPlaybackCommand,
      sendTransport: (action) => {
        sendTransportCommand(bridge, BrowserWindow.getAllWindows(), action);
      },
      stateStore: core.store,
    });

    await openEnvironmentWindows();

    app.on("activate", focusOrCreateMainWindow);
    if (pendingFocusRequest) {
      pendingFocusRequest = false;
      focusOrCreateMainWindow();
    }
  } catch (error: unknown) {
    console.error("[lounge-watch] startup failed", error);
    if (smokeEnabled) {
      const failedRun = smokeRun ?? createSmokeRun();
      failedRun.noteMainError(error);
      console.log(SMOKE_REPORT_PREFIX + JSON.stringify(failedRun.report()));
      app.exit(1);
    }
    app.quit();
  }
};

const shutdown = async (): Promise<void> => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  stopThemeWatch?.();
  stopThemeWatch = undefined;
  nativeTheme.removeListener("updated", onNativeThemeUpdated);
  geometryBinder.flush();
  pageResume.flush();
  mprisService?.dispose();
  mprisService = undefined;
  if (pluginRuntime !== undefined) {
    disposePluginRuntime(pluginRuntime);
    pluginRuntime = undefined;
  }
  try {
    activeCore?.stop();
  } catch (error: unknown) {
    console.error("[lounge-watch] core shutdown failed", error);
  }
  try {
    await configStore?.dispose();
  } catch (error: unknown) {
    console.error("[lounge-watch] config flush failed", error);
  }
  configStore = undefined;
  setTimeout(() => {
    console.warn("[lounge-watch] quit did not complete; forcing exit");
    app.exit(0);
  }, FORCE_EXIT_TIMEOUT_MS).unref();
  app.quit();
};

if (hasSingleInstanceLock) {
  app.setAppUserModelId(APP_ID);
  app.on("second-instance", focusOrCreateMainWindow);

  void bootstrap();

  app.on("before-quit", (event) => {
    if (shuttingDown) {
      return;
    }
    console.info("[lounge-watch] before-quit: starting shutdown");
    event.preventDefault();
    void shutdown();
  });

  app.on("window-all-closed", () => {
    console.info("[lounge-watch] window-all-closed");
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
