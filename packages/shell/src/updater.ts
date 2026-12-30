/**
 * User-driven update checking and installation across Linux, macOS and Windows.
 *
 * The release pipeline publishes each platform's `latest*.yml` feed next to its
 * artifacts, and `electron-builder` writes `app-update.yml` into the packaged
 * `resources/` from the `build.publish` block in `apps/music/package.json`
 * (GitHub Releases). That file is the feed `electron-updater` reads, so this
 * module needs no URL of its own — nothing here is configured by hand. The
 * trust anchor is the Ed25519 public key `updateManifest.publicKey` embeds into
 * the same file: `electron-updater` verifies each signed manifest before a
 * download begins, and refuses an unsigned or tampered feed.
 *
 * ## What a check turns into
 *
 * Nothing installs itself. A check that finds a newer version only publishes it;
 * the `update-state` push reaches the toast and the settings card, where the
 * user chooses **Download & install**. That action downloads the update, waits
 * for it to verify, and only then installs and restarts the app. `autoDownload`
 * and `autoInstallEvent = "manual"` keep every step after the check on the
 * user's click, including quitting the app: closing the app never installs a
 * pending update.
 *
 * ## The check is optional, the manual check is not
 *
 * `updates.checkOnStart` (config store) decides whether a session checks after
 * startup, and is off only because the user said so. The settings card's
 * **Check for updates** button always works: an app that started offline, or a
 * check that failed, can try again without restarting. Turning the toggle back
 * on checks immediately.
 *
 * ## Where the updater is available
 *
 * An unpackaged tree (dev, tests, `dist:dir`) has no `app-update.yml` and is not
 * a packaged install, so the controller reports `canUpdate: false` and leaves
 * `electron-updater` unloaded. In-place updates are for installs that are not
 * managed by a system package manager: the Linux AppImage (detected through the
 * `APPIMAGE` variable the runtime exports), and packaged macOS and Windows
 * builds. Linux deb and pacman installs are updated by their package manager,
 * so the controller stays inert there and settings points at Releases.
 *
 * ## What is tested
 *
 * The controller is exercised against a fake `electron-updater` facade
 * (`updater.test.ts`): the state machine, the no-auto-install invariants, the
 * delayed startup check, manual checks and the download-then-install order.
 * `LOUNGE_FAKE_UPDATE` previews the available-update UI without touching the
 * network or a real updater.
 */
import { existsSync } from "node:fs";
import path from "node:path";

import type { UpdateRelease, UpdateState, UpdateStatus } from "@lounge/ipc";
import { app } from "electron";
// Type-only on purpose: `electron-updater` is loaded dynamically in the
// packaged path below, so nothing here costs a startup require.
import type {
  ProgressInfo,
  UpdateDownloadedEvent,
  UpdateInfo,
} from "electron-updater";

import { changelogUrl, releasesUrl, releaseTagUrl } from "./release-links";

/**
 * Delay before the startup check.
 *
 * The check competes with page load, CDP attach and plugin startup for network
 * and main-process time; ten seconds in, startup is done and a slow check cannot
 * delay the first window or a first track.
 */
export const UPDATE_CHECK_DELAY_MS = 10_000;

/**
 * Whether this packaged build has the update config electron-updater reads.
 *
 * `app-update.yml` is written into `resources/` only by targets that support
 * in-place updates. An unpackaged run or a `dist:dir` build has none, so the
 * controller stays inert there instead of failing every check.
 */
export const hasUpdateConfig = (): boolean => {
  const { resourcesPath } = process;
  return (
    typeof resourcesPath === "string" &&
    existsSync(path.join(resourcesPath, "app-update.yml"))
  );
};

export interface UpdateSupport {
  readonly appImagePath?: string | undefined;
  readonly isPackaged: boolean;
  /** Whether a packaged macOS bundle carries a real signature. Defaults true. */
  readonly macSigned?: boolean | undefined;
  readonly platform: NodeJS.Platform;
  readonly updateConfigPresent: boolean;
}

/**
 * Whether an install can check for and apply updates itself.
 *
 * Pure so the gate is testable without Electron or the filesystem: a packaged
 * install with an update config is required, and on Linux only an AppImage
 * qualifies. Deb and pacman installs are owned by their package manager.
 */
export const supportsInPlaceUpdates = ({
  appImagePath,
  isPackaged,
  macSigned,
  platform,
  updateConfigPresent,
}: UpdateSupport): boolean => {
  if (!isPackaged || !updateConfigPresent) {
    return false;
  }
  if (platform === "linux") {
    return appImagePath !== undefined && appImagePath !== "";
  }
  if (platform === "darwin") {
    // Squirrel.Mac refuses to install an update over an unsigned bundle.
    return macSigned !== false;
  }
  return platform === "win32";
};

/**
 * The `electron-updater` facade this controller drives.
 *
 * Referenced only through the dynamic import: the value import at the top of
 * this file is the startup require the lazy loading exists to remove.
 */
export type AutoUpdater = (typeof import("electron-updater"))["autoUpdater"];

/**
 * What `import("electron-updater")` answers at runtime, in the shapes it takes.
 *
 * electron-updater is ESM in v7, but Node's ESM-from-CJS interop and the
 * bundler's SSR transform can still hand `autoUpdater` over either directly or
 * under `default`. The resolver accepts both so the packaged main bundle does
 * not depend on one loader's shape.
 */
interface UpdaterModule {
  readonly autoUpdater?: AutoUpdater;
  readonly default?: { readonly autoUpdater?: AutoUpdater } | undefined;
}

/**
 * The `electron-updater` facade from one module namespace, in either interop
 * shape.
 */
export const resolveAutoUpdater = (module: UpdaterModule): AutoUpdater => {
  const facade = module.autoUpdater ?? module.default?.autoUpdater;
  if (facade === undefined) {
    throw new Error("electron-updater resolved without an autoUpdater export");
  }
  return facade;
};

/** The production loader: the module's single dynamic import. */
const loadUpdaterModule = async (): Promise<
  typeof import("electron-updater")
> => await import("electron-updater");

const clampPercent = (percent: number): number =>
  Math.min(100, Math.max(0, Math.round(percent)));

const describeError = (error: unknown): string => {
  let message = "unknown error";
  if (error instanceof Error) {
    ({ message } = error);
  } else if (typeof error === "string") {
    message = error;
  }
  const trimmed = message.trim();
  return trimmed === "" ? "unknown error" : trimmed;
};

export interface UpdateControllerOptions {
  /**
   * Version to pretend is available, for previewing the flow.
   *
   * Set from `LOUNGE_FAKE_UPDATE`, and a preview switch only: with a value here
   * the controller arms nothing, checks nothing and installs nothing — it
   * publishes the state a found update would produce, so the toast, the menu
   * entry and the settings card can be exercised without a release. The actions
   * that would download or open a browser log instead of acting.
   */
  readonly fakeUpdateVersion?: string | undefined;
  /** Current installed version, shown by the settings card. */
  readonly currentVersion: string;
  /** Current value of the persisted toggle; the config store stays the truth. */
  readonly isCheckOnStart: () => boolean;
  /** Runs whenever the state the windows render changes. */
  readonly onChange: (state: UpdateState) => void;
  /** Opens a link; injected so this module never imports `shell`. */
  readonly openExternal: (url: string) => Promise<void>;
  /** Writes the toggle; a rejection is logged by the caller, not here. */
  readonly persistCheckOnStart: (enabled: boolean) => void;
  /** Repository the changelog and releases links point at. */
  readonly repositoryUrl: string;
  /** Log tag, e.g. `lounge-music` or `lounge-watch`. */
  readonly logTag: string;
  /**
   * Whether this build can update itself. Defaults to the packaged +
   * `app-update.yml` + non-package-manager gate; injected so tests can exercise
   * the flow without a real package or filesystem.
   */
  readonly isSupported?: () => boolean;
  /** Whether the packaged macOS bundle is signed; defaults to true. */
  readonly macSigned?: boolean | undefined;
  /**
   * Loads `electron-updater`. Defaults to the dynamic import; injected so tests
   * can prove it stays unloaded on unsupported runs and observe a load failure
   * without a real module.
   */
  readonly loadUpdater?: () => Promise<typeof import("electron-updater")>;
}

export interface UpdateController {
  /** Runs one manual check; also used by the startup timer and the toggle. */
  readonly check: () => void;
  /** Downloads the found update, verifies it, installs it and restarts. */
  readonly downloadAndInstall: () => void;
  /** Opens the found release's notes, or the releases page before one exists. */
  readonly openChangelog: () => void;
  /** Opens the repository's Releases page. */
  readonly openReleases: () => void;
  readonly setCheckOnStart: (enabled: boolean) => void;
  /** Arms the session's startup check. Idempotent. */
  readonly start: () => void;
  /** What the settings dialog and the toast render. */
  readonly state: () => UpdateState;
}

export const createUpdateController = (
  options: UpdateControllerOptions
): UpdateController => {
  const logTag = `[${options.logTag}]`;
  const releaseChangelogUrl = (info: UpdateInfo): string => {
    if ("tag" in info && typeof info.tag === "string" && info.tag !== "") {
      return releaseTagUrl(options.repositoryUrl, info.tag);
    }
    return changelogUrl(options.repositoryUrl, info.version);
  };
  let armed = false;
  /** Whether this install can update itself at all. */
  let canUpdate = (
    options.isSupported ??
    (() =>
      supportsInPlaceUpdates({
        appImagePath: process.env.APPIMAGE,
        isPackaged: app.isPackaged,
        macSigned: options.macSigned,
        platform: process.platform,
        updateConfigPresent: hasUpdateConfig(),
      }))
  )();
  /** Whether the controller is armed to talk to the updater. */
  let active = false;
  let updater: AutoUpdater | null = null;
  let status: UpdateStatus = "idle";
  let release: UpdateRelease | null = null;
  let progressPercent: number | null = null;
  let error: string | null = null;

  const state = (): UpdateState => ({
    canUpdate,
    checkOnStart: options.isCheckOnStart(),
    currentVersion: options.currentVersion,
    error,
    progressPercent,
    release,
    releasesUrl: releasesUrl(options.repositoryUrl),
    status,
  });

  const publish = (): void => {
    options.onChange(state());
  };

  const fail = (cause: unknown): void => {
    const message = describeError(cause);
    if (status === "error" && error === message) {
      return;
    }
    status = "error";
    error = message;
    progressPercent = null;
    console.warn(`${logTag} update failed: ${message}`);
    publish();
  };

  const installNow = (): void => {
    if (updater === null) {
      return;
    }
    if (options.fakeUpdateVersion !== undefined) {
      console.info(`${logTag} FAKE UPDATE: install and restart is a no-op`);
      return;
    }
    console.info(
      `${logTag} installing update ${release?.version ?? "unknown"} and restarting`
    );
    updater.quitAndInstall();
  };

  /**
   * Runs one check and lets the `electron-updater` events drive the state.
   *
   * The state flips to `checking` before the request leaves so the settings
   * button and the toast reflect the pending round immediately; a result event
   * or a rejection replaces it.
   */
  const check = (): void => {
    if (!active || updater === null) {
      return;
    }
    if (
      status === "checking" ||
      status === "downloading" ||
      status === "installing"
    ) {
      return;
    }
    status = "checking";
    error = null;
    progressPercent = null;
    publish();
    void checkForUpdates();
  };

  const checkForUpdates = async (): Promise<void> => {
    if (updater === null) {
      return;
    }
    try {
      await updater.checkForUpdates();
    } catch (error_: unknown) {
      // The `error` event normally reports this; keep the fallback so a facade
      // that rejects without emitting still leaves the UI in an honest state.
      console.warn(`${logTag} update check failed`, error_);
      fail(error_);
    }
  };

  /**
   * Loads `electron-updater` and registers the state-machine events.
   *
   * Everything below runs only for a packaged build with an update config, so
   * an unpackaged, `dist:dir` or fake-update run never pays for the library in
   * startup time or RAM. A failed load degrades to `canUpdate: false` with a
   * visible error instead of throwing into startup.
   */
  const activateUpdater = async (): Promise<void> => {
    let module: typeof import("electron-updater");
    try {
      module = await (options.loadUpdater ?? loadUpdaterModule)();
      updater = resolveAutoUpdater(module);
    } catch (error_: unknown) {
      console.warn(`${logTag} updater could not be loaded`, error_);
      canUpdate = false;
      fail(error_);
      return;
    }
    // The controller state stays the only field; the handlers below read the
    // resolved local, so a null narrowing never rests on control flow through
    // the try above.
    const autoUpdater = resolveAutoUpdater(module);

    // The product decision: nothing downloads or installs without a click.
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallEvent = "manual";
    // v27 refuses every update check until the cross-origin header policy is
    // explicit. GitHub's release downloads redirect to a CDN; this app sends
    // no custom request headers (no private-repo token), so none are forwarded.
    autoUpdater.crossOriginHeaders = () => [];

    autoUpdater.on("update-available", (info: UpdateInfo) => {
      release = {
        changelogUrl: releaseChangelogUrl(info),
        version: info.version,
      };
      status = "available";
      progressPercent = null;
      error = null;
      console.info(`${logTag} update available: ${info.version}`);
      publish();
    });
    autoUpdater.on("update-not-available", (info: UpdateInfo) => {
      release = null;
      status = "up-to-date";
      progressPercent = null;
      error = null;
      console.info(`${logTag} up to date (${info.version})`);
      publish();
    });
    autoUpdater.on("download-progress", (info: ProgressInfo) => {
      if (status !== "downloading") {
        return;
      }
      const percent = clampPercent(info.percent);
      if (percent === progressPercent) {
        return;
      }
      progressPercent = percent;
      publish();
    });
    autoUpdater.on("update-downloaded", (info: UpdateDownloadedEvent) => {
      release = {
        changelogUrl: releaseChangelogUrl(info),
        version: info.version,
      };
      status = "installing";
      progressPercent = 100;
      error = null;
      console.info(
        `${logTag} update ${info.version} downloaded; installing and restarting`
      );
      publish();
      // The user clicked Download & install; the click is the consent to
      // restart, so the flow finishes without a second prompt.
      installNow();
    });
    autoUpdater.on("error", (cause: Error) => {
      console.warn(`${logTag} updater error`, cause.message);
      fail(cause);
    });

    if (!options.isCheckOnStart()) {
      console.info(`${logTag} update check on start disabled in settings`);
      return;
    }

    // A pending check must not be the reason the process stays alive at quit.
    setTimeout(() => {
      check();
    }, UPDATE_CHECK_DELAY_MS).unref();
  };

  const showChangelog = async (url: string): Promise<void> => {
    try {
      await options.openExternal(url);
    } catch (error_: unknown) {
      console.warn(`${logTag} could not open the release link`, error_);
    }
  };

  const downloadAndInstall = (): void => {
    if (options.fakeUpdateVersion !== undefined) {
      console.info(
        `${logTag} FAKE UPDATE: download, install and restart is a no-op`
      );
      return;
    }
    if (!active || updater === null || release === null) {
      return;
    }
    if (
      status === "downloading" ||
      status === "installing" ||
      status === "checking"
    ) {
      return;
    }
    if (status !== "available" && status !== "error") {
      return;
    }

    status = "downloading";
    progressPercent = 0;
    error = null;
    console.info(`${logTag} downloading update ${release.version}`);
    publish();

    const autoUpdater = updater;
    void (async () => {
      try {
        await autoUpdater.downloadUpdate();
      } catch (error_: unknown) {
        // `error` usually reports this too; fail is idempotent for the same
        // message so the UI cannot get two conflicting pushes.
        fail(error_);
      }
    })();
  };

  const start = (): void => {
    if (armed) {
      return;
    }
    armed = true;

    if (options.fakeUpdateVersion !== undefined) {
      canUpdate = true;
      release = {
        changelogUrl: changelogUrl(
          options.repositoryUrl,
          options.fakeUpdateVersion
        ),
        version: options.fakeUpdateVersion,
      };
      status = "available";
      progressPercent = null;
      error = null;
      console.info(
        `${logTag} FAKE UPDATE ${release.version}: nothing is checked, downloaded or installed`
      );
      publish();
      return;
    }

    if (!canUpdate) {
      console.info(
        `${logTag} update check skipped (updates are not available in this build)`
      );
      return;
    }

    active = true;
    void activateUpdater();
  };

  const openReleases = (): void => {
    const url = releasesUrl(options.repositoryUrl);
    if (options.fakeUpdateVersion !== undefined) {
      console.info(`${logTag} FAKE UPDATE: releases would open ${url}`);
      return;
    }
    void showChangelog(url);
  };

  const openChangelog = (): void => {
    const url = release?.changelogUrl ?? releasesUrl(options.repositoryUrl);
    if (options.fakeUpdateVersion !== undefined) {
      console.info(`${logTag} FAKE UPDATE: changelog would open ${url}`);
      return;
    }
    void showChangelog(url);
  };

  const setCheckOnStart = (enabled: boolean): void => {
    options.persistCheckOnStart(enabled);
    publish();
    if (enabled) {
      // The user just asked for a check; making them restart to get one would
      // be a worse answer than the request.
      check();
    }
  };

  return {
    check,
    downloadAndInstall,
    openChangelog,
    openReleases,
    setCheckOnStart,
    start,
    state,
  };
};
