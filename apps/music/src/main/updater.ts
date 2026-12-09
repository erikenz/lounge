/**
 * Update checking and installation: one check per session, AppImage only.
 *
 * The release pipeline publishes `latest-linux.yml` next to the artifacts, and
 * `electron-builder` writes `app-update.yml` into the packaged `resources/` from
 * the `build.publish` block in `apps/music/package.json` (GitHub Releases). That
 * file is the feed `electron-updater` reads, so this module needs no URL of its
 * own — nothing here is configured by hand.
 *
 * ## What a check turns into
 *
 * A check that finds a newer version downloads it in the background and installs
 * it when the app quits: the next launch is the new version. Nothing restarts
 * the app under the user — a relaunch in the middle of a track is the one thing
 * an update must not do — so `install` exists for a user who wants the new
 * version now, and both the menu and the corner toast offer it. The download is
 * differential against the running AppImage, so a small version step costs a
 * small transfer.
 *
 * ## The check is optional, the install is not
 *
 * `updates.checkOnStart` (config store) decides whether a session checks at all,
 * and is off only because the user said so. Turning it back on checks
 * immediately instead of waiting for the next launch: a toggle that appears to do
 * nothing for a session is a toggle people click twice. Turning it off does not
 * cancel a download already in flight, and never cancels an install already
 * waiting — the update was already downloaded, and silently dropping it would
 * make the toggle a trap.
 *
 * ## AppImage only
 *
 * `electron-updater`'s `AppImageUpdater` replaces the AppImage file, which needs
 * no elevation. A deb or pacman install belongs to the system package manager,
 * where installing means asking for root; that is a different feature with a
 * different owner, so those builds check nothing. The gate is `process.env
 * .APPIMAGE`, the variable the AppImage runtime exports and the one
 * `electron-updater` itself refuses to run without.
 *
 * ## The artifact name has no version, on purpose
 *
 * `electron-updater` installs by moving the downloaded file over the running
 * AppImage, and it only does that in place when the running file's name carries
 * no version; with a version in the name it writes the new file *beside* the old
 * one, and whatever started the app (a menu entry, a shell alias) keeps starting
 * the old version. `build.appImage.artifactName` is therefore
 * `lounge-music-${arch}.AppImage` while deb and pacman keep the versioned name.
 * See `docs/DECISIONS.md` entry 13.
 *
 * ## Why there is no test
 *
 * This module is glue: every branch either forwards an `electron-updater` event
 * to the console or remembers the downloaded version. The logic worth testing
 * lives in `electron-updater` itself and in the pure helper it calls
 * (`release-links`); faking its event emitter here would only assert that a
 * listener was registered. The check is a no-op outside a packaged AppImage, so
 * the test suite and `pnpm dev` never touch the network through it, and
 * `LOUNGE_FAKE_UPDATE` is how the state it publishes gets exercised at all.
 */
import type { UpdateReady, UpdateState } from "@lounge/ipc";
import { app } from "electron";
import { autoUpdater } from "electron-updater";

import { changelogUrl } from "./release-links";

/**
 * Delay before the first (and only) check.
 *
 * The check competes with page load, CDP attach and plugin startup for network
 * and main-process time; ten seconds in, startup is done and a slow check cannot
 * delay the first window or a first track.
 */
export const UPDATE_CHECK_DELAY_MS = 10_000;

export interface UpdateControllerOptions {
  /**
   * Version to pretend has already downloaded, for previewing the toast.
   *
   * Set from `LOUNGE_FAKE_UPDATE`, and a preview switch only: with a value here
   * the controller arms nothing, checks nothing and installs nothing — it
   * publishes the state a finished download would produce, so the toast, the
   * menu entry and the settings line can be exercised without a release. The two
   * actions that would leave the app log instead of acting, so a preview cannot
   * relaunch the app or open a 404 in a browser.
   */
  readonly fakeUpdateVersion?: string | undefined;
  /** Current value of the persisted toggle; the config store stays the truth. */
  readonly isCheckOnStart: () => boolean;
  /** Runs whenever the state the windows render changes. */
  readonly onChange: (state: UpdateState) => void;
  /** Opens the changelog; injected so this module never imports `shell`. */
  readonly openExternal: (url: string) => Promise<void>;
  /** Writes the toggle; a rejection is logged by the caller, not here. */
  readonly persistCheckOnStart: (enabled: boolean) => void;
  /** Repository the changelog link points at. */
  readonly repositoryUrl: string;
}

export interface UpdateController {
  /** Installs the downloaded update and relaunches. No-op before a download. */
  readonly install: () => void;
  /** Opens the downloaded version's release notes. No-op before a download. */
  readonly openChangelog: () => void;
  readonly setCheckOnStart: (enabled: boolean) => void;
  /** Arms the session's check. Idempotent. */
  readonly start: () => void;
  /** What the settings window and the toast render. */
  readonly state: () => UpdateState;
}

export const createUpdateController = (
  options: UpdateControllerOptions
): UpdateController => {
  let armed = false;
  /** Whether this install can update itself at all (packaged AppImage). */
  let active = false;
  let ready: UpdateReady | null = null;

  const state = (): UpdateState => ({
    checkOnStart: options.isCheckOnStart(),
    ready,
  });

  const publish = (): void => {
    options.onChange(state());
  };

  const check = async (): Promise<void> => {
    if (!active) {
      return;
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (error: unknown) {
      // A failed check (offline, rate-limited, a GitHub hiccup) is never fatal:
      // the app is fully usable without it and the next session tries again.
      console.warn("[lounge-music] update check failed", error);
    }
  };

  const start = (): void => {
    if (armed) {
      return;
    }
    armed = true;

    if (options.fakeUpdateVersion !== undefined) {
      ready = {
        changelogUrl: changelogUrl(
          options.repositoryUrl,
          options.fakeUpdateVersion
        ),
        version: options.fakeUpdateVersion,
      };
      console.info(
        `[lounge-music] FAKE UPDATE ${ready.version}: nothing is checked, downloaded or installed`
      );
      publish();
      return;
    }

    // Dev runs are skipped on purpose: there is no `app-update.yml` in an
    // unpackaged tree, and `electron-updater` would throw on load.
    if (!app.isPackaged) {
      console.info("[lounge-music] update check skipped (unpackaged build)");
      return;
    }
    if (!process.env.APPIMAGE) {
      console.info(
        "[lounge-music] update check skipped (not an AppImage install)"
      );
      return;
    }

    active = true;

    // Download in the background, install on quit. Both are `electron-updater`
    // defaults turned into the product decision: the update never interrupts
    // playback, and the next launch is the new version.
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on("update-available", (info) => {
      console.info(`[lounge-music] update available: ${info.version}`);
    });
    autoUpdater.on("update-not-available", (info) => {
      console.info(`[lounge-music] up to date (${info.version})`);
    });
    autoUpdater.on("update-downloaded", (info) => {
      ready = {
        changelogUrl: changelogUrl(options.repositoryUrl, info.version),
        version: info.version,
      };
      console.info(
        `[lounge-music] update ${info.version} downloaded; it installs on quit or on restart`
      );
      publish();
    });
    autoUpdater.on("error", (error: Error) => {
      console.warn("[lounge-music] updater error", error.message);
    });

    if (!options.isCheckOnStart()) {
      console.info("[lounge-music] update check disabled in settings");
      return;
    }

    // A pending check must not be the reason the process stays alive at quit.
    setTimeout(() => {
      void check();
    }, UPDATE_CHECK_DELAY_MS).unref();
  };

  const showChangelog = async (url: string): Promise<void> => {
    try {
      await options.openExternal(url);
    } catch (error: unknown) {
      console.warn("[lounge-music] could not open the changelog", error);
    }
  };

  const install = (): void => {
    if (ready === null) {
      return;
    }
    if (options.fakeUpdateVersion !== undefined) {
      console.info("[lounge-music] FAKE UPDATE: restart to update is a no-op");
      return;
    }
    console.info(`[lounge-music] installing update ${ready.version}`);
    autoUpdater.quitAndInstall();
  };

  const openChangelog = (): void => {
    if (ready === null) {
      return;
    }
    if (options.fakeUpdateVersion !== undefined) {
      console.info(
        `[lounge-music] FAKE UPDATE: changelog would open ${ready.changelogUrl}`
      );
      return;
    }
    void showChangelog(ready.changelogUrl);
  };

  const setCheckOnStart = (enabled: boolean): void => {
    options.persistCheckOnStart(enabled);
    publish();
    if (enabled) {
      // The user just asked for a check; making them restart to get one would
      // be a worse answer than the request.
      void check();
    }
  };

  return { install, openChangelog, setCheckOnStart, start, state };
};
