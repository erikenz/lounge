import path from "node:path";

import { createIntegrationCore } from "@lounge/core";
import type { IntegrationCore } from "@lounge/core";
import { resolveLanguage, setLanguage, t } from "@lounge/i18n";
import { createMainBridge, loungeChannels } from "@lounge/ipc";
import type {
  AppCommand,
  AppState,
  IpcInvokeEvent,
  LoungeChannels,
  MainBridge,
  PluginCommand,
  SettingsCommand,
  SettingsDialogCommand,
  SubscriptionCommand,
  ThemeState,
  UpdateCommand,
  UpdateToastCommand,
  VideoEvent,
  VideoHealth,
} from "@lounge/ipc";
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

import {
  isMusicHomeUrl,
  isMusicUrl,
  MUSIC_ORIGIN,
} from "../shared/music-origin";
import { isSignInUrl } from "../shared/sign-in-origin";
import { aboutDialogOptions, OPEN_REPOSITORY_BUTTON } from "./about";
import type { AboutInfo } from "./about";
import { createAppWindow } from "./app-window";
import { loadExtensions, parseExtensionPaths } from "./extensions";
import { createFixtureSink } from "./fixture-sink";
import { withSenderPolicy } from "./ipc-senders";
import { startMpris } from "./mpris";
import type { MprisService } from "./mpris";
import { mayNavigate } from "./navigation-policy";
import {
  createMusicPluginRuntime,
  disposePluginRuntime,
  enablePersistedPlugins,
  sendPlaybackCommand,
} from "./plugins";
import { toWebRequestLike } from "./request-block";
import { createSnapshotSubscriptions } from "./snapshot-subscriptions";
import { isMusicWindowTarget, selectSnapshotTargets } from "./snapshot-targets";
import { startMusicSession } from "./startup-sequence";
import { isTransportTarget, sendTransportCommand } from "./transport";
import { MIN_HEIGHT, MIN_WIDTH, windowOptionsFrom } from "./window-geometry";

// NOTE on window positioning: on native Wayland, Electron cannot position,
// move or resize windows (xdg-shell has no global coordinates), and running
// under XWayland (`--ozone-platform=x11`) fails to render windows in some
// compositing environments. Panel layout therefore belongs to the COMPOSITOR
// (e.g. Hyprland windowrules with float + move/size per panel title), not to
// the app. The kit's remembered-geometry support activates only when the
// platform allows it.

// App identity on Linux: the XDG app_id (Wayland) / WM_CLASS (X11) that
// desktop window rules (e.g. Hyprland workspace 8) key on. Must run before
// `app` is ready and match the installed .desktop file.
//
// `ELECTRON_RUN_AS_NODE=1` makes the Electron binary run as plain Node: the
// `electron` module resolves to a path string, `app` is undefined, and the
// process dies with a TypeError that names neither the cause nor the fix. Some
// terminals export it (T3 Code's does), so say what actually happened.
if (app === undefined) {
  console.error(
    "Lounge must start under Electron, but ELECTRON_RUN_AS_NODE is set in this shell.\n" +
      "Unset it and retry: env -u ELECTRON_RUN_AS_NODE pnpm -F lounge-music dev"
  );
  process.exit(1);
}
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
const CONFIG_FILE_NAME = "config.json";
/**
 * Product name and source home shown by the About dialog.
 *
 * The name is the packaged `productName` (`app.getName()` would return the
 * lower-case `lounge-music` data directory instead), and the URL has to match
 * `homepage` in `apps/music/package.json`.
 */
const APP_NAME = "Lounge Music";
const REPOSITORY_URL = "https://github.com/erikenz/lounge";
/** Window icon (Linux/Windows; macOS uses the bundled .icns). */
const APP_ICON_PATH = app.isPackaged
  ? path.join(process.resourcesPath, "icon.png")
  : path.join(app.getAppPath(), "assets/icon.png");
const GEOMETRY_DEBOUNCE_MS = 400;
/**
 * Hard ceiling on the graceful quit. A renderer can veto a window close and a
 * close queued behind a page load may never run at all, so the quit is never
 * trusted to finish on its own; past this the process exits regardless.
 */
const FORCE_EXIT_TIMEOUT_MS = 4000;
/** Env flags (documented in the README section of the task, not user facing). */
const RECORD_FIXTURES_ENV = "LOUNGE_RECORD_FIXTURES";
const DEBUG_STATE_ENV = "LOUNGE_DEBUG_STATE";
/**
 * Force the development entries (DevTools, force-reload) into the View menu.
 *
 * Unpackaged builds get them anyway; this is for a packaged build that has to
 * be inspected on purpose.
 */
const DEBUG_MENU_ENV = "LOUNGE_DEBUG_MENU";
const SETTINGS_ENV = "LOUNGE_SETTINGS";
/**
 * Comma-separated unpacked Chrome extension directories (opt-in, none bundled).
 * Loaded in `bootstrap` right after `app.whenReady`, i.e. before the music
 * window exists, so a `document_start` content script still sees the first
 * page load. See `extensions.ts`.
 */
const LOAD_EXTENSIONS_ENV = "LOUNGE_LOAD_EXTENSIONS";
/**
 * Version to pretend was just downloaded, for previewing the update toast.
 *
 * A preview switch, never set in normal use: with it set the updater checks
 * nothing, downloads nothing and installs nothing — the app simply renders the
 * state a found update would produce, so the toast, the menu entry and the
 * settings card can be seen without waiting for a release.
 */
const FAKE_UPDATE_ENV = "LOUNGE_FAKE_UPDATE";
/**
 * Launch-verification mode for agents and CI: the app starts, the music
 * window's document finishes loading, a bounded window collects errors, then
 * the process prints one JSON report line on stdout and exits with the verdict
 * as its status code. No sign-in and no playback are required. Works in
 * packaged builds too — smoke of a packaged AppImage is exactly the check that
 * was missing when the auto-update path shipped dead in v0.9.0-v0.10.0 while
 * every unit test stayed green (vitest's transform masks Electron-runtime
 * interop). See `smoke.ts`.
 */
const SMOKE_ENV = "LOUNGE_SMOKE";
/**
 * Port for an external CDP client (chrome-devtools MCP, playwright-cli) to
 * attach to the app's windows. Applied by the main process itself, before
 * `app.whenReady`, because electron-vite spawns Electron and drops unknown CLI
 * switches — the documented direct-launch recipe still works, this flag just
 * makes the port first-class. Works in packaged builds too (the
 * `LOUNGE_DEBUG_MENU` precedent: a packaged build inspected on purpose).
 * Chromium allows one debugger client per target, so while it is set the app's
 * own CDP interceptor stays dormant for the session. See `remote-debugging.ts`.
 */
const REMOTE_DEBUGGING_PORT_ENV = "LOUNGE_REMOTE_DEBUGGING_PORT";
/**
 * Overrides the remote-debugging default: unpackaged builds expose the default
 * port (9222) unless this is `0`, packaged builds only with `1`. An explicit
 * `LOUNGE_REMOTE_DEBUGGING_PORT` wins when both are set.
 */
const REMOTE_DEBUGGING_ENV = "LOUNGE_REMOTE_DEBUGGING";
/**
 * Redirects the user-data directory for a run: agents drive the app against a
 * disposable config, so a smoke or debugging session cannot rewrite the real
 * login session or settings. Development builds only: redirecting the session
 * that holds the YouTube Music login is the same privilege class as writing
 * its InnerTube traffic to a directory of someone else's choosing.
 */
const USER_DATA_ENV = "LOUNGE_USER_DATA";
/**
 * Reads a development-only env switch, and nothing at all in a packaged build.
 *
 * The switches below hand out privileges a shipped app must not grant on
 * demand: loading arbitrary unpacked extensions into the session that holds the
 * YouTube Music login, or writing that page's InnerTube traffic into a
 * directory of someone else's choosing. Both are reachable by anything that can
 * set the user's environment, so a packaged build ignores them.
 *
 * Deliberately not routed through here: `LOUNGE_FAKE_UPDATE` (a preview that is
 * documented to work in packaged builds too), `LOUNGE_DEBUG_MENU` (whose one
 * purpose is a packaged build), and the smoke / remote-debugging switches,
 * whose entire purpose is exercising the app as it will actually run —
 * including packaged builds. `LOUNGE_USER_DATA` below stays development-only
 * for the same reason `LOUNGE_RECORD_FIXTURES` is: both grant reach into the
 * session that holds the user's YouTube Music login.
 */
const devEnv = (name: string): string | undefined =>
  app.isPackaged ? undefined : process.env[name];

/**
 * Automation switches, applied at module scope because both must shape the
 * process before `app.whenReady` can run:
 *
 * - `LOUNGE_USER_DATA` redirects the user-data directory before anything can
 *   resolve it (the config store, the update feed cache, the session that
 *   holds the YouTube Music login), so an agent run gets a disposable config
 *   and a smoke or debugging session cannot rewrite the user's real one.
 * - `LOUNGE_REMOTE_DEBUGGING_PORT` registers the Chromium remote-debugging
 *   switches: Chromium reads them from the browser process's own command line
 *   only, so this module-scope moment is when they must land.
 */
const userDataOverride = devEnv(USER_DATA_ENV);
if (userDataOverride !== undefined) {
  const resolved = path.resolve(userDataOverride);
  app.setPath("userData", resolved);
  console.info(`[lounge-music] userData redirected to ${resolved}`);
}

// One process owns the session and config store. A second launch focuses the
// existing window instead of racing writes, SQLite locks and the updater's file
// replacements (on Windows the lock is scoped to the same userData directory).
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  console.info("[lounge-music] another instance is already running");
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
    // Node-based CDP clients (puppeteer, chrome-devtools MCP, playwright)
    // connect over WebSocket; without this Chromium rejects the handshake.
    app.commandLine.appendSwitch("remote-allow-origins", "*");
    console.info(
      `[lounge-music] remote debugging on ${debuggingPlan.connectUrl} (the app's own interceptor stays attached; wait for Chromium's "DevTools listening" line)`
    );
  }
} catch (error: unknown) {
  // A debug flag must not fail the startup: log loudly and continue without.
  console.error(
    "[lounge-music]",
    error instanceof Error ? error.message : error
  );
}

const smokeEnabled = process.env[SMOKE_ENV] === "1";

const DEBUG_OVERLAY_WIDTH = 400;
const DEBUG_OVERLAY_HEIGHT = 560;

// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
const RENDERER_ROOT = path.join(__dirname, "../renderer");
const DEBUG_OVERLAY_PATH = path.join(RENDERER_ROOT, "debug/index.html");

let activeCore: IntegrationCore | undefined;
let activeBridge: MainBridge<LoungeChannels> | undefined;
let configStore: ConfigStore | undefined;
/** The update controller; created once the config store and bridge exist. */
let updates: UpdateController | undefined;
let themeState: ThemeState = DEFAULT_THEME_STATE;
let themeFileState: ThemeState = DEFAULT_THEME_STATE;
let stopThemeWatch: (() => void) | undefined;
let pluginRuntime: ReturnType<typeof createMusicPluginRuntime> | undefined;
/** The exported MPRIS player; undefined when the session bus is unavailable. */
let mprisService: MprisService | undefined;
/** The music window, for the menu entry that steers it back home. */
let musicWindow: BrowserWindow | undefined;
let shuttingDown = false;
/** A second launch arrived before bootstrap finished wiring the first window. */
let pendingFocusRequest = false;
/** Pending geometry persist; set while the music window can still be read. */
let flushGeometry: (() => void) | undefined;
/** Assigned when a smoke run begins; read by the bootstrap failure path. */
let smokeRun: SmokeRun | undefined;
/**
 * Fan-out between the preload bridge and whichever core is live.
 *
 * Module scope rather than a `bootstrap` local: the bus outlives a single music
 * window, so a core rebuilt for a recreated window (`activate`) subscribes to the
 * same stream the bridge publishes into.
 */
const videoEvents = createVideoEventBus();

/**
 * Remembers the music page for the next start while the resume option is on.
 *
 * Only URLs on the music origin are saved; sign-in and error pages pass an
 * origin rule that never matches, so they can never become the startup URL.
 */
const pageResume = createPageResumeBinder(
  {
    enabled: () => configStore?.get("resume.enabled") === true,
    saveUrl: (url) => {
      try {
        configStore?.set("resume.lastUrl", url);
      } catch (error: unknown) {
        console.warn("[lounge-music] could not persist the last page", error);
      }
    },
  },
  isMusicUrl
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

const warnTheme = (message: string): void => {
  console.warn("[lounge-music] theme", message);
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

/**
 * The push service: every one-way main->renderer state delivery (`state-snapshot`,
 * `plugin-state`, `update-state`) goes through one guarded, primed implementation
 * (`push-service.ts`). The payload sources and targeting rules below are the ones
 * the per-channel helpers used to re-implement inline; the channel split is
 * untouched.
 */
const pushService = createPushService<LoungeChannels>({
  bridge: () => activeBridge,
  warn: (channel, code, message) => {
    console.warn("[lounge-music] push rejected", channel, code, message);
  },
  windows: () => BrowserWindow.getAllWindows(),
});

/**
 * The per-window `state-snapshot` subscriptions the preload bridge reports.
 *
 * Priming resolves the window a sender belongs to per registration and pushes
 * through the service's guarded single-target path, so a fresh subscriber gets
 * exactly the payload a store push would have delivered.
 */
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
  // Delivery narrows to the windows holding an active `state-snapshot`
  // subscription, cut out of the windows the origin-trust rule already accepts
  // (`selectSnapshotTargets` runs first): a record can only remove a target,
  // never add one. Priming happens when a window subscribes, not on
  // `did-finish-load` — a reload re-subscribes from its fresh document and is
  // primed then, and an unsubscribed window gets zero pushes.
  select: (windows) =>
    selectSnapshotTargets(windows, RENDERER_ROOT).filter((window) =>
      subscriptions.subscribed(window.webContents)
    ),
});

pushService.register("plugin-state", {
  payload: () => pluginRuntime?.pluginState(),
  // The in-page settings dialog renders this snapshot, so the music window is
  // the only target: a `data:` overlay panel or a `file:` debug page has no
  // dialog to render it in.
  primeOnLoad: true,
  select: (windows) => windows.filter((window) => isMusicWindowTarget(window)),
});

pushService.register("settings-dialog", {
  // Opening the dialog is an event, not state: the dialog stays closed until
  // main says open (menu, Ctrl+, or LOUNGE_SETTINGS), and a reload must not
  // resurrect it on its own.
  payload: (): SettingsDialogCommand => ({ action: "open" }),
  select: (windows) => windows.filter((window) => isMusicWindowTarget(window)),
});

pushService.register("update-state", {
  payload: () => updates?.state(),
  // The in-page update toast (and the dialog's App section) read this; selected
  // by the same rule as snapshots so a reload primes the music page too.
  primeOnLoad: true,
  select: (windows) => selectSnapshotTargets(windows, RENDERER_ROOT),
});

pushService.register("app-state", {
  // The dialog's App section renders the persisted menu-bar preference. Like
  // `plugin-state`, only the music window holds the dialog.
  payload: (): AppState => ({
    customTheme: currentAppearance().customTheme,
    isMac: process.platform === "darwin",
    menuAutoHide: configStore?.get("menu.autoHide") ?? DEFAULT_MENU_AUTO_HIDE,
    resumeOnStart:
      configStore?.get("resume.enabled") ?? DEFAULT_RESUME_ON_START,
    themeMode: currentAppearance().mode,
  }),
  primeOnLoad: true,
  select: (windows) => windows.filter((window) => isMusicWindowTarget(window)),
});

pushService.register("theme-state", {
  // The theme reaches every app document: the music page (and its injected
  // widgets and shadow-root dialog), plugin overlay panels, and the debug page.
  payload: () => themeState,
  primeOnLoad: true,
  select: (windows) => selectSnapshotTargets(windows, RENDERER_ROOT),
});

/** Only same-origin music.youtube.com targets are ever loaded on request. */
const toMusicUrl = (candidate: string): string | undefined => {
  try {
    const url = new URL(candidate);
    return url.origin === MUSIC_ORIGIN ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

/**
 * A popup URL this window may take over, or `undefined` for one to discard.
 *
 * The page and the Google sign-in it hands off to are shown by the music window
 * itself, so the flow stays in the session that holds the cookies — a separate
 * `BrowserWindow` would be a second window the app does not track, and the sign-in
 * popup YouTube Music can open would otherwise be dropped on the floor.
 */
const toSteerableUrl = (candidate: string): string | undefined =>
  toMusicUrl(candidate) ?? (isSignInUrl(candidate) ? candidate : undefined);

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

/**
 * Sends the music window back to YouTube Music.
 *
 * The window has no address bar and no back button, and the sign-in flow it
 * may follow (`./navigation-policy`) can be abandoned; without this a user who
 * closes Google's page is left with no way home. Both the View menu and the
 * page's context menu point here.
 */
const steerBackToMusic = (): void => {
  const window = musicWindow;
  if (window === undefined || window.isDestroyed()) {
    return;
  }
  void loadInWindow(window, MUSIC_ORIGIN);
};

/** Where the music window opens: the saved page when resume is on, else home. */
const musicStartupUrl = (): string =>
  resumeStartupUrl(configStore?.get("resume"), isMusicUrl, MUSIC_ORIGIN);

interface Debounced {
  /** Runs the task after the delay, restarting the timer when called again. */
  readonly schedule: () => void;
  /** Runs a pending task right now instead of waiting for the timer. */
  readonly flush: () => void;
}

const debounce = (task: () => void, delayMs: number): Debounced => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const schedule = (): void => {
    cancel();
    timer = setTimeout(() => {
      timer = undefined;
      task();
    }, delayMs);
  };
  const flush = (): void => {
    if (timer === undefined) {
      return;
    }
    cancel();
    task();
  };
  return { flush, schedule };
};

/**
 * Applies the menu-bar preference to one live window.
 *
 * `setAutoHideMenuBar(true)` does not hide an already visible bar on its own, so
 * the visibility is set alongside it: the toggle takes effect immediately and
 * Alt still brings an auto-hidden bar back.
 */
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
  const window = createAppWindow("music", {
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

  // Popups are denied by default; same-origin music.youtube.com navigations are
  // steered into this window instead of an unmanaged BrowserWindow, and so is a
  // sign-in popup — it is the same flow in a window the app already tracks.
  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = toSteerableUrl(url);
    if (target !== undefined && target !== "") {
      void loadInWindow(window, target);
    }
    return { action: "deny" };
  });

  // A page-initiated top-level navigation may move between the music page and
  // Google's sign-in pages, and nowhere else (`./navigation-policy`). Signing in
  // IS such a navigation — the *Sign in* button is an ordinary link to
  // accounts.google.com — so the rule has to admit it, or the button does
  // nothing at all. In-page (SPA) route changes never emit this event, so the
  // player's own routing is untouched; anything else — an ad frame's
  // `target="_top"`, a redirect to a foreign origin — would leave the window
  // showing a document the app cannot track, so it is blocked and logged.
  window.webContents.on("will-navigate", (event) => {
    if (mayNavigate(window.webContents.getURL(), event.url)) {
      return;
    }
    event.preventDefault();
    console.warn("[lounge-music] blocked navigation to", event.url);
  });

  // A server-side redirect never fires `will-navigate` for where it lands: the
  // guard above approves the request to music.youtube.com, but the response's
  // `Location` can point anywhere else, and the window would follow silently —
  // the exact hole #32 found. `will-redirect` fires after the redirect response
  // and before the navigation commits, and its `preventDefault` cancels the
  // navigation; the same `mayNavigate` rule decides it, so the two guards
  // cannot disagree. Subframes are left alone (`isMainFrame`): ad frames
  // navigate all the time, and only the top frame's document is the one the
  // app tracks.

  window.webContents.on("will-redirect", (event) => {
    if (!event.isMainFrame) {
      return;
    }
    if (mayNavigate(window.webContents.getURL(), event.url)) {
      return;
    }
    event.preventDefault();
    console.warn("[lounge-music] blocked redirect to", event.url);
  });

  // The page installs a `beforeunload` guard once the player is live, and that
  // guard can veto a window close. A user-initiated close may still be vetoed,
  // but a close the app itself started must not be: a vetoed quit leaves the
  // process alive with the plugin runtime and the config store already disposed.
  window.webContents.on("will-prevent-unload", (event) => {
    if (!shuttingDown) {
      return;
    }
    console.info("[lounge-music] ignoring page unload veto during shutdown");
    event.preventDefault();
  });

  // The page's native right-click menu is built on every popup from the
  // click's own params and the app's identity; plugins and their panels stay in
  // the settings dialog.
  window.webContents.on("context-menu", (_event, params) => {
    const menu = Menu.buildFromTemplate(
      buildContextMenuTemplate({
        backToApp: steerBackToMusic,
        backToAppEnabled: !isMusicHomeUrl(window.webContents.getURL()),
        backToAppId: "context-back-to-music",
        backToAppLabel: t("context.backToYouTubeMusic"),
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

  // Every page sets its own title ("YouTube Music"); keep the window titled
  // after the app instead of inheriting the page's title.
  window.on("page-title-updated", (event) => {
    event.preventDefault();
    window.setTitle(APP_NAME);
  });

  return window;
};

/**
 * Temporary PoC monitor: a local page (our own code) fed by the same preload
 * bridge. It never loads remote content and keeps the sandbox baseline.
 */
const createDebugOverlay = async (): Promise<BrowserWindow> => {
  const overlay = createAppWindow("debug-overlay", {
    width: DEBUG_OVERLAY_WIDTH,
    height: DEBUG_OVERLAY_HEIGHT,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: "#101014",
    title: "Lounge state",
  });

  overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  try {
    await overlay.loadFile(DEBUG_OVERLAY_PATH);
  } catch (error: unknown) {
    console.error("[lounge-music] debug overlay failed to load", error);
  }

  return overlay;
};

/**
 * Everything that reacts to a changed update picture: the menu grows or loses
 * its install entry, and both surfaces re-render the state.
 *
 * Whether the toast is on screen is the page's own business — it renders when a
 * found update arrives and removes itself when dismissed — so main keeps no
 * "already announced" bookkeeping, and a dismissed toast is not resurrected by
 * an unrelated push (the page compares versions).
 */
const onUpdateStateChange = (): void => {
  refreshAppMenu();
  pushService.push("update-state");
};

/** Builds the update controller over the config store the app loaded. */
const createUpdates = (store: ConfigStore): UpdateController => {
  // Empty string counts as unset: `env FOO= cmd` is a plausible reflex.
  const fakeUpdateVersion = process.env[FAKE_UPDATE_ENV];
  return createUpdateController({
    currentVersion: app.getVersion(),
    fakeUpdateVersion:
      fakeUpdateVersion === undefined || fakeUpdateVersion === ""
        ? undefined
        : fakeUpdateVersion,
    isCheckOnStart: () =>
      store.get("updates.checkOnStart") ?? DEFAULT_CHECK_ON_START,
    onChange: onUpdateStateChange,
    openExternal: async (url) => {
      await shell.openExternal(url);
    },
    persistCheckOnStart: (enabled) => {
      try {
        store.set("updates.checkOnStart", enabled);
      } catch (error: unknown) {
        console.warn(
          "[lounge-music] could not persist the update setting",
          error
        );
      }
    },
    logTag: "lounge-music",
    macSigned:
      process.platform === "darwin" && app.isPackaged
        ? isMacAppSigned()
        : undefined,
    repositoryUrl: REPOSITORY_URL,
  });
};

/**
 * The settings dialog's update actions: persist the toggle, check manually,
 * start the download-and-install flow, or open the releases page.
 *
 * The sender policy has already established that this came from the music page,
 * and every action is bounded to what the update controller owns; no field can
 * carry a URL or a command.
 */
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

/**
 * The settings dialog's app-level preference actions.
 *
 * Main is the only writer of `menu.autoHide`: the preference is persisted first,
 * then applied to the live music window and pushed back to the dialog so a
 * rejected or coalesced write still converges on the stored truth.
 */
const handleAppCommand = (payload: AppCommand): void => {
  const store = configStore;
  if (store === undefined) {
    throw new Error("the config store is not running");
  }
  switch (payload.action) {
    case "set-menu-auto-hide": {
      store.set("menu.autoHide", payload.value);
      applyMenuAutoHide(musicWindow, payload.value);
      pushService.push("app-state");
      return;
    }
    case "set-resume-on-start": {
      if (payload.value) {
        store.set("resume.enabled", true);
        // The page already open is the one that should resume, even before
        // any further navigation.
        if (musicWindow !== undefined && !musicWindow.isDestroyed()) {
          pageResume.capture(resumeWindowSeam(musicWindow));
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
    default: {
      // Unreachable: the wire schema enumerates the actions.
      payload satisfies never;
      throw new Error(`unknown app action: ${String(payload)}`);
    }
  }
};

/**
 * The in-page toast's update actions.
 *
 * The toast is rendered into the music page, so its channel is trusted to the
 * music origin and nowhere else. These are the two actions that leave the app:
 * a relaunch into the new version, and opening a browser at a link main composed.
 */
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
      // The union is exhaustive, so this arm is unreachable; it exists so a new
      // action cannot be added without a handler and still compile.
      payload satisfies never;
    }
  }
};

/** The name, version and repository the About entry reports. */
const aboutInfo = (): AboutInfo => ({
  name: APP_NAME,
  repository: REPOSITORY_URL,
  version: app.getVersion(),
});

/**
 * The About dialog: version and the one link worth carrying (the repository).
 *
 * The URL is a constant, so opening it is a narrow, deliberate privilege — the
 * app opens nothing the user did not ask for in this dialog.
 */
const showAboutDialog = async (): Promise<void> => {
  const about = aboutInfo();
  const { response } = await dialog.showMessageBox(aboutDialogOptions(about));
  if (response === OPEN_REPOSITORY_BUTTON) {
    await shell.openExternal(about.repository);
  }
};

/**
 * Installs (or re-installs) the application menu.
 *
 * Called once after startup and whenever the update picture changes, which is
 * the only thing the menu depends on now that plugin controls live in the
 * settings dialog and the page's context menu.
 */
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
      // A packaged build ships the menu the README describes: no debugger on the
      // signed-in session and no force-reload that skips the app's own handling.
      backToApp: steerBackToMusic,
      backToAppId: "back-to-music",
      backToAppLabel: t("menu.backToYouTubeMusic"),
      debugEntries: !app.isPackaged || process.env[DEBUG_MENU_ENV] === "1",
      isMac: process.platform === "darwin",
      installUpdate: () => {
        // The menu is a trusted main-process surface, so it can start the same
        // user-driven download-and-install flow as the toast and settings card.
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
 * Tells the music page's preload to open the in-page settings dialog.
 *
 * The dialog is page UI, not a window: main owns only the "open" event and
 * pushes the two snapshots it renders alongside it, so a dialog that opens
 * while a state push was missed still converges on its first frame. It stays
 * modeless over the player and closes itself on its own button or Esc.
 */
const openSettingsDialog = (): void => {
  const channels = [
    "settings-dialog",
    "plugin-state",
    "update-state",
    "app-state",
  ] as const;
  for (const channel of channels) {
    pushService.push(channel);
  }
};

/**
 * Opens the local windows the environment asks for.
 *
 * Both are dev/automation switches rather than user-facing features, and both
 * open after plugins start so their first snapshot is already meaningful.
 */
const openEnvironmentWindows = async (): Promise<void> => {
  if (process.env[DEBUG_STATE_ENV] === "1") {
    await createDebugOverlay();
    // The overlay is a fresh window: this push is its first snapshot, and its
    // own load hook keeps it current from then on.
    pushService.push("state-snapshot");
  }
  if (process.env[SETTINGS_ENV] === "1") {
    openSettingsDialog();
  }
};

/**
 * Ctrl+, (Cmd+, on macOS) on the music window opens the settings dialog.
 *
 * `before-input-event` is the only keyboard seam a page's own listeners cannot
 * swallow, so the shortcut works even while YouTube's UI has focus.
 */
const attachSettingsShortcut = (window: BrowserWindow): void => {
  window.webContents.on("before-input-event", (event, input) => {
    const action = settingsShortcutAction(input, process.platform === "darwin");
    if (action === "ignore") {
      return;
    }
    // Only the keyDown half can keep the key from the page; a keyUp open
    // cannot retroactively suppress a keydown the page already saw.
    if (action === "open-prevented") {
      event.preventDefault();
    }
    openSettingsDialog();
  });
};

const persistWindowState = (
  window: BrowserWindow,
  store: ConfigStore
): void => {
  if (window.isDestroyed()) {
    return;
  }
  // Normal bounds keep a maximized/fullscreen/minimized close from overwriting
  // the size and position the window restores to.
  const state: WindowState = {
    ...window.getNormalBounds(),
    maximized: window.isMaximized(),
  };
  try {
    store.set("window", state);
  } catch (error: unknown) {
    console.warn("[lounge-music] could not persist window geometry", error);
  }
};

/**
 * Wires one music window's geometry persistence: debounced persist on
 * resize/move, flush on close. Re-bound for every music window — a recreated
 * window (macOS activate) otherwise loses persistence along with the window it
 * was first bound to.
 */
const bindWindowGeometry = (window: BrowserWindow): void => {
  const geometry = debounce(() => {
    if (configStore) {
      persistWindowState(window, configStore);
    }
  }, GEOMETRY_DEBOUNCE_MS);
  flushGeometry = geometry.flush;
  window.on("resize", geometry.schedule);
  window.on("move", geometry.schedule);
  window.on("close", () => {
    // Closing is the last moment the geometry can be read, so the pending
    // debounce is flushed instead of racing it.
    if (configStore) {
      persistWindowState(window, configStore);
    }
    flushGeometry = undefined;
  });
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
  if (directory === undefined || directory === "") {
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

/**
 * Points the integration layer at one music window.
 *
 * The core's CDP interceptor is bound to a single `webContents`, so it cannot
 * follow the app to a window that replaces the one it attached to: after a
 * close + `activate` it would stay on the destroyed target and track identity,
 * lyrics and the queue would never resolve again. A core over the new window's
 * `webContents` is the fix, wired as on first launch for the parts the core owns
 * — the state pushes, the current snapshot and the fixture recorder — which is
 * why bootstrap and `activate` both come through here.
 *
 * Returns the new core: bootstrap builds the app's store holders (the plugin
 * runtime, MPRIS) on it.
 */
const attachCoreToWindow = (window: BrowserWindow): IntegrationCore => {
  const core = createIntegrationCore({
    videoEvents: videoEvents.source,
    webContentsLike: toWebContentsLike(window.webContents),
    // Always intercept, port open or not. The port's external clients and the
    // app's own debugger coexist (both attached sessions worked side by side
    // and fed the same store), and a plain dev session — a port nobody ever
    // connects to — must not lose the wire: without InnerTube traffic the
    // store never learns the track, which is what silently killed synced
    // lyrics in every dev build. If Electron does refuse the attach because
    // something else owns the target, the interceptor reports that and the
    // session idles wire-side exactly as before (`./remote-debugging.ts`).
    intercept: true,
  });
  const previous = activeCore;
  activeCore = core;

  const bridge = activeBridge;
  if (bridge !== undefined) {
    // Both halves a window needs: the change pushes, and the snapshot of what is
    // already playing. The push service resolves targets and guards per call.
    core.store.subscribe(() => {
      pushService.push("state-snapshot");
    });
    pushService.push("state-snapshot");
  }

  startFixtureRecording(core, devEnv(RECORD_FIXTURES_ENV));

  if (previous !== undefined) {
    // After the new core is live: the old one is still subscribed to the shared
    // video-event bus, and a live listener would keep applying events to a store
    // nothing renders any more. `stop` is idempotent and swallows a detach on a
    // destroyed target, but a throwing teardown must not cost the new core.
    try {
      previous.stop();
    } catch (error: unknown) {
      console.warn("[lounge-music] old core shutdown failed", error);
    }
  }

  return core;
};

/**
 * Brings the music window back to the front (MPRIS `Raise`).
 *
 * Any window the app has closed — including the music window on a platform where
 * closing it does not quit — is skipped: `show`/`focus` on a destroyed window
 * throws.
 */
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

/** Opens a fresh music window after the previous one was closed (macOS activate
 * or a second launch). Re-points the live core instead of rebuilding holders. */
const openMainWindow = (): void => {
  if (shuttingDown) {
    return;
  }
  const window = createMainWindow(
    configStore?.get("window") ?? {},
    configStore?.get("menu.autoHide") ?? DEFAULT_MENU_AUTO_HIDE
  );
  musicWindow = window;
  bindWindowGeometry(window);
  bindPageResume(window);
  attachSettingsShortcut(window);
  if (activeCore === undefined) {
    attachCoreToWindow(window);
  } else {
    activeCore.retarget(toWebContentsLike(window.webContents));
  }
  void loadInWindow(window, musicStartupUrl());
};

/** Focuses the main window when it exists, otherwise recreates it. */
const focusOrCreateMainWindow = (): void => {
  if (shuttingDown) {
    return;
  }
  const existing = musicWindow;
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

/**
 * Runs the smoke protocol against the real app.
 *
 * Collects renderer console errors, renderer crashes and unhandled
 * main-process errors from the moment the music window exists. The first
 * `did-finish-load` arms the grace window (long enough for the preload, the
 * plugin runtime and — with `LOUNGE_SETTINGS=1` — the settings dialog to act);
 * whichever lands first, the grace elapsing or the deadline, prints one
 * prefixed JSON report line on stdout and exits with the verdict as the status
 * code. `app.exit` is deliberate: smoke measures startup, it does not run
 * teardown.
 */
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
    // First load wins: a reload must not move the reported load time, and the
    // grace timer must not restart for a document the run already accepted.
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
  // The handlers exist only while smoke runs, so the app's own crash
  // semantics are untouched in every other mode.
  process.on("uncaughtException", (error) => {
    run.noteMainError(error);
  });
  process.on("unhandledRejection", (reason) => {
    run.noteMainError(reason);
  });
  setTimeout(finish, SMOKE_DEADLINE_MS).unref();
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

    // Extensions load first: a `document_start` content script only reaches the
    // music window's first navigation if it is registered before that window
    // exists. They go into the default session — the one holding the user's
    // YouTube Music login — and are reloaded every launch, since Electron does
    // not restore extensions across restarts.
    await loadExtensions(
      session.defaultSession.extensions,
      parseExtensionPaths(devEnv(LOAD_EXTENSIONS_ENV))
    );

    // Pages are granted nothing by default. Electron's built-in handler grants
    // every permission request, so this is the only place the app's privacy
    // promise is enforced for pages; see `permissions.ts` for the allowlist.
    //
    // The check path is the second half: without a check handler Electron answers
    // `Notification.permission` and `navigator.permissions.query` with "granted"
    // for everything, for any frame, so a page could show desktop notifications
    // without ever emitting a request. Both halves read the same allowlist.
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

    configStore = await createConfigStore({
      directory: app.getPath("userData"),
      fileName: CONFIG_FILE_NAME,
    });
    applyThemeAppearance();
    nativeTheme.on("updated", onNativeThemeUpdated);

    const language = resolveLanguage(configStore.get("language"));
    setLanguage(language);
    if (language !== configStore.get("language")) {
      configStore.set("language", language);
    }

    // Snapshot the persisted volume NOW, before the music window exists: the
    // volume loop persists every level the page reports, and YouTube's own
    // restore is one of them, so by the time the plugin runtime is built the
    // config value can already be the page's. This number is what seeds the
    // restore target (`volume-loop.ts`).
    const storedVolume = configStore.get("volume");

    const mainWindow = createMainWindow(
      configStore.get("window") ?? {},
      configStore.get("menu.autoHide") ?? DEFAULT_MENU_AUTO_HIDE
    );
    musicWindow = mainWindow;

    // Smoke starts with the music window: its first `did-finish-load` is the
    // load the protocol waits for, and the window is created before anything
    // navigates it, so no load event can slip past the listeners.
    if (smokeEnabled) {
      beginSmokeRun(mainWindow);
    }

    // The update controller exists before any window that renders update state:
    // the settings dialog and the update toast both read it, and the config store
    // is the only authority on the toggle.
    updates = createUpdates(configStore);

    // The bridge is wired through the sender policy: every invoke listener
    // consults its channel's trust rule before the payload is even validated, so
    // a cross-origin frame the music page embeds cannot reach a handler. See
    // `ipc-senders.ts`.
    const bridge = createMainBridge(
      withSenderPolicy(ipcMain, { rendererRoot: RENDERER_ROOT }),
      loungeChannels,
      {
        "video-event": (payload: VideoEvent) => {
          // Volume persistence is part of the volume loop (`volume-loop.ts`):
          // the core maps `volumechange` into a store patch, and the loop
          // persists from there. Nothing to do here beyond publishing.
          videoEvents.publish(toCoreVideoEvent(payload));
        },
        "video-health": (payload: VideoHealth) => {
          // The core exposes no hook-health setter; the store's `update` seam is
          // the documented writer path. Resolved per call: a recreated music
          // window replaces the core, and health from the new window must land in
          // the store the app renders.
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
          // Panels only exist while their plugin is enabled, so a command with no
          // runtime is a bug worth rejecting rather than swallowing.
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
          // Every accepted command changes what the dialog shows: the plugin's
          // enabled flag, a setting, or both. A rejected one throws above and
          // pushes nothing.
          pushService.push("plugin-state");
        },
        "app-command": handleAppCommand,
        "update-command": handleUpdateCommand,
        "update-toast-command": handleUpdateToastCommand,
        "subscription-command": (
          payload: SubscriptionCommand,
          event: IpcInvokeEvent
        ) => {
          // The sender policy has already gated this channel's senders; the
          // tracker re-checks the document trust and drops stale records.
          subscriptions.apply(payload, event);
        },
      }
    );

    activeBridge = bridge;
    // The core comes up against the bridge: its state reaches the windows through
    // it, so the wiring starts with the bridge in place. See
    // {@link attachCoreToWindow}.
    const core = attachCoreToWindow(mainWindow);
    attachSettingsShortcut(mainWindow);
    // The music window exists before `browser-window-created` is registered, so
    // it is primed here, naming its channels: a reload must re-render a toast
    // main still has and restore the settings dialog's snapshot. (`state-snapshot`
    // was never primed for this window; the store pushes cover it.)
    pushService.primeWindow(mainWindow, [
      "app-state",
      "plugin-state",
      "theme-state",
      "update-state",
    ]);

    // Every window the app opens after this point — a plugin's overlay panel
    // included, since panels are BrowserWindows like any other — starts from the
    // current state instead of waiting for the next store change.
    app.on("browser-window-created", (_event, window) => {
      pushService.primeWindow(window);
    });

    bindWindowGeometry(mainWindow);
    bindPageResume(mainWindow);

    // Startup ordering (issue #70): the persisted request-blocking rules must be
    // registered on the session's `webRequest` BEFORE the first navigation to
    // the music origin leaves the session — otherwise a whole start's worth of
    // ad and tracker requests escapes the `adblocker` unblocked, and an enabled
    // adblocker never protects the very first load. Plugins that depend on a
    // loaded document stay safe: their
    // page scripts run through the inject seam's `did-finish-load` re-injection
    // contract (the seam re-runs every remembered script once the first real
    // document finishes loading), and overlays are independent windows. The
    // bridge and the music window's own web-request filter are the app halves of
    // the two optional plugin seams (`ctx.transport`, `ctx.requests`).
    //
    await startMusicSession({
      loadMusicPage: async () => {
        await loadInWindow(mainWindow, musicStartupUrl());
      },
      startPlugins: async () => {
        // Read the module-level store here: a closure does not keep the
        // bootstrap-scope narrowing, and the same guard pattern as the bridge
        // handlers makes a missing store an error instead of a TypeError.
        const store = configStore;
        if (store === undefined) {
          throw new Error("the config store is not running");
        }
        // Startup enable failures are recorded here and read by `pluginState`
        // so the settings card can badge a plugin that did not start without
        // dropping it from the persisted selection.
        const startFailures = new Map<string, string>();
        const runtime = createMusicPluginRuntime({
          bridge,
          configStore: store,
          readCookies: async (url) =>
            await mainWindow.webContents.session.cookies
              .get({ url })
              .then((cookies) =>
                cookies.map(({ name, value }) => ({ name, value }))
              ),
          startFailures,
          stateStore: core.store,
          storedVolume,
          webRequest: toWebRequestLike(
            mainWindow.webContents.session.webRequest
          ),
        });
        pluginRuntime = runtime;
        await enablePersistedPlugins(runtime, store, startFailures);
        // The application menu needs the update controller, which exists; plugin
        // enablement no longer affects it, so this installs the menu once.
        refreshAppMenu();
      },
    });

    // Update checking comes up after the plugins: it is the least urgent thing
    // the app does, and it must never delay or depend on the shell's startup.
    // Starting the controller is what arms the delayed check (and honours the
    // `updates.checkOnStart` setting, or `LOUNGE_FAKE_UPDATE`); a finished
    // download rebuilds the menu and reaches the dialog and toast through
    // `onUpdateStateChange`.
    updates.start();

    // MPRIS is the app's window onto the desktop session: it starts once the
    // core, the music window and the menu exist.
    mprisService = await startMpris({
      hasTransportTarget: () =>
        BrowserWindow.getAllWindows().some((window) =>
          isTransportTarget(window)
        ),
      quit: () => {
        app.quit();
      },
      raise: () => {
        // Read per call: a recreated music window replaces the tracked one,
        // and this closure must raise the live window, not the one MPRIS
        // started with.
        const window = musicWindow;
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
    console.error("[lounge-music] startup failed", error);
    if (smokeEnabled) {
      // A smoke run that never reached its own report path still owes the
      // runner a verdict: fail fast with a report instead of the runner
      // timing out against a dead child.
      const failedRun = smokeRun ?? createSmokeRun();
      failedRun.noteMainError(error);
      console.log(SMOKE_REPORT_PREFIX + JSON.stringify(failedRun.report()));
      app.exit(1);
    }
    // Nothing came up, so nothing will ever close: with no window there is no
    // `window-all-closed` either, and the process would sit there invisible with
    // no services. `before-quit` tolerates the partial state (every teardown step
    // is null-guarded), so quitting here is the whole cleanup.
    app.quit();
  }
};

/** Idempotent: stops plugins, the integration core and flushes the config store. */
const shutdown = async (): Promise<void> => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  stopThemeWatch?.();
  stopThemeWatch = undefined;
  nativeTheme.removeListener("updated", onNativeThemeUpdated);
  // Before anything is torn down: the window is still alive here, the store is
  // still writable, and this is the last moment the geometry can be recorded.
  flushGeometry?.();
  pageResume.flush();
  // The bus name goes first: a shell must stop seeing a player whose commands
  // would have nowhere to land while the runtime and the store are torn down.
  mprisService?.dispose();
  mprisService = undefined;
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
  // Dropped, not just flushed: a timer or a last video event may still fire and
  // must not write to a closed store.
  configStore = undefined;
  // The quit below can still be swallowed (a vetoed close, a close queued
  // behind a page load). Never let that leave a zombie holding no services.
  setTimeout(() => {
    console.warn("[lounge-music] quit did not complete; forcing exit");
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
    console.info("[lounge-music] before-quit: starting shutdown");
    event.preventDefault();
    void shutdown();
  });

  app.on("window-all-closed", () => {
    console.info("[lounge-music] window-all-closed");
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
