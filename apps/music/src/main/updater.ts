/**
 * Update checking: one conservative check per session, no download, no install.
 *
 * The release pipeline publishes `latest-linux.yml` next to the artifacts, and
 * `electron-builder` writes `app-update.yml` into the packaged `resources/` from
 * the `build.publish` block in `apps/music/package.json` (GitHub Releases). That
 * file is the feed `electron-updater` reads, so this module needs no URL of its
 * own — nothing here is configured by hand.
 *
 * The feed names artifacts as `lounge-music-<version>-<arch>.<ext>`, which is why
 * `build.linux.artifactName` has no spaces: GitHub stores an uploaded asset under
 * its file name, and a release asset with a space in it would not match the URL
 * the feed advertises, so every download would 404.
 *
 * ## Deliberately check-only
 *
 * `electron-updater` defaults to `autoDownload: true` and
 * `autoInstallOnAppQuit: true`, i.e. a check would silently pull tens of
 * megabytes and replace the app on the next quit. Whether Lounge updates itself
 * is a product decision that has not been taken, so both are switched off here:
 * this pass only *learns* that an update exists and says so in the log. Turning
 * an available update into a download later is a UI decision (a prompt or a
 * settings toggle) and belongs on top of these events, not inside them.
 *
 * ## Why there is no test
 *
 * This module is glue: every branch either forwards an `electron-updater` event
 * to the console or reads `app.isPackaged`. The logic worth testing lives in
 * `electron-updater` itself; faking its event emitter would only assert that a
 * listener was registered. The check is a no-op outside a packaged build, so the
 * test suite and `pnpm dev` never touch the network through it.
 */
import { app } from "electron";
import { autoUpdater } from "electron-updater";

/**
 * Delay before the first (and only) check.
 *
 * The check competes with page load, CDP attach and plugin startup for network
 * and main-process time; ten seconds in, startup is done and a slow check cannot
 * delay the first window or a first track.
 */
export const UPDATE_CHECK_DELAY_MS = 10_000;

/** Set once so a second call (a re-run bootstrap) cannot stack listeners. */
let started = false;

const checkOnce = async (): Promise<void> => {
  try {
    await autoUpdater.checkForUpdates();
  } catch (error: unknown) {
    // A failed check (offline, rate-limited, a GitHub hiccup) is never fatal:
    // the app is fully usable without it and the next session tries again.
    console.warn("[lounge-music] update check failed", error);
  }
};

/**
 * Starts the session's update check. Idempotent; a no-op outside a packaged app.
 *
 * Called from `bootstrap` after the plugins are enabled. Dev runs are skipped on
 * purpose: there is no `app-update.yml` in an unpackaged tree, and
 * `electron-updater` would throw on load.
 */
export const startUpdateChecker = (): void => {
  if (started) {
    return;
  }
  started = true;

  if (!app.isPackaged) {
    console.info("[lounge-music] update check skipped (unpackaged build)");
    return;
  }

  // Conservative mode: report, never download or install (see the file header).
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  autoUpdater.on("update-available", (info) => {
    console.info(
      `[lounge-music] update available: ${info.version} (downloading is disabled)`
    );
  });
  autoUpdater.on("update-not-available", (info) => {
    console.info(`[lounge-music] up to date (${info.version})`);
  });
  autoUpdater.on("update-downloaded", (info) => {
    console.info(`[lounge-music] update downloaded: ${info.version}`);
  });
  autoUpdater.on("error", (error: Error) => {
    console.warn("[lounge-music] updater error", error.message);
  });

  // A pending check must not be the reason the process stays alive at quit.
  setTimeout(() => {
    void checkOnce();
  }, UPDATE_CHECK_DELAY_MS).unref();
};
