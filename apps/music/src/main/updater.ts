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
 *
 * ## What an update has to prove
 *
 * `electron-updater` checks the downloaded file against the feed's `sha512`, but
 * the feed arrives over the same connection as the checksum it carries, so on its
 * own it proves the file matches the feed and nothing about who wrote the feed.
 * The app therefore carries its own anchor: {@link UPDATE_FEED_PUBLIC_KEY}, an
 * Ed25519 key a release feed must be signed with. A download becomes `ready` only
 * after the feed it came from verified; a feed that does not verify is logged and
 * never offered, so neither the toast nor the menu can install it.
 *
 * The install itself is time-boxed for the page's sake: `install` is a command
 * the music page can send, so it is honored only within
 * {@link INSTALL_WINDOW_MS} of the ready push.
 *
 * ## What is tested
 *
 * The signature and URL helpers ({@link verifyFeedSignature}, {@link feedUrlFor})
 * are pure and covered by `updater.test.ts`; faking the `electron-updater` event
 * emitter would only assert that a listener was registered. The check is a no-op
 * outside a packaged AppImage, so the test suite and `pnpm dev` never touch the
 * network through it, and `LOUNGE_FAKE_UPDATE` is how the state it publishes gets
 * exercised at all.
 */
import { createPublicKey, verify as verifyBytes } from "node:crypto";

import type { UpdateReady, UpdateState } from "@lounge/ipc";
import { app } from "electron";
// Type-only on purpose: `electron-updater` is loaded dynamically in the
// AppImage-gated path below, so nothing here costs a startup require.
import type { UpdateDownloadedEvent } from "electron-updater";

import { changelogUrl } from "./release-links";

/**
 * Delay before the first (and only) check.
 *
 * The check competes with page load, CDP attach and plugin startup for network
 * and main-process time; ten seconds in, startup is done and a slow check cannot
 * delay the first window or a first track.
 */
export const UPDATE_CHECK_DELAY_MS = 10_000;

/**
 * The document `electron-updater` reads the version and the file checksums from,
 * and therefore the document a release signature has to cover.
 */
const FEED_FILE = "latest-linux.yml";

/**
 * Suffix of the detached Ed25519 signature over {@link FEED_FILE}.
 *
 * Deliberately not `.sig`: CI already publishes GPG signatures under that name
 * for a person running `gpg --verify` (README), and checking one of those
 * in-process would mean shipping an OpenPGP parser. Ed25519 verification is part
 * of `node:crypto`, and the key that does it is pinned in the app instead of
 * downloaded beside the signature it checks.
 */
const FEED_SIGNATURE_SUFFIX = ".ed25519";

/**
 * The key a release feed must be signed with, base64 (DER/SPKI), or the empty
 * string for "no anchor configured".
 *
 * Pinned (issue #57): the maintainer half is live — `release.yml` signs every
 * `latest-linux*.yml` with the matching private key (`openssl pkeyutl -sign
 * -rawin`, repo secret `ED25519_PRIVATE_KEY`) and publishes the `.ed25519`
 * sidecar as a release asset. From the build that carries this key on, a feed
 * that does not verify is refused (fail-closed). Rotation is a
 * re-pin: a new keypair, a new value here, and the release line that embeds it.
 */
export const UPDATE_FEED_PUBLIC_KEY =
  "MCowBQYDK2VwAyEAImt3fJ44gDxZIJvsBHgeeaaydEiENWipScnM3ovtfOU=";

/**
 * How long after the ready push an `install` is honored.
 *
 * `install` reaches this module from the in-page toast, so it arrives on a
 * channel the music page — and any script that gets into it — can invoke. That
 * makes it plausible only while the page was just told an update is ready: later
 * than that it is a page asking to restart the app, and the update installs on
 * quit anyway.
 */
export const INSTALL_WINDOW_MS = 5 * 60_000;

/**
 * Whether `signature` is a valid Ed25519 signature over `feed` by `publicKey`.
 *
 * An empty key, a key that is not a public key, and a signature of the wrong size
 * all answer false: this decides whether an update is offered at all, so every
 * input it cannot positively verify has to mean "no".
 */
export const verifyFeedSignature = (
  publicKey: string,
  feed: Uint8Array,
  signature: Uint8Array
): boolean => {
  if (publicKey === "") {
    return false;
  }

  try {
    const key = createPublicKey({
      format: "der",
      key: Buffer.from(publicKey, "base64"),
      type: "spki",
    });

    // Ed25519 hashes the message itself, so there is no separate digest.
    return verifyBytes(null, feed, key, signature);
  } catch {
    return false;
  }
};

/**
 * The provider-resolved URL of the downloaded artifact.
 *
 * The `update-downloaded` event carries the feed's ORIGINAL file list, where
 * `files[].url` is the name as the feed lists it — a relative file name like
 * `lounge-music-x86_64.AppImage`, useless for deriving the release the
 * artifact came from, and exactly what the first release after #74 fed to
 * `new URL` as an unhandled rejection once the check itself stopped crashing.
 * The provider resolves those names against its own base URL, and that
 * resolution is recomputed here: same info, same tag, same answer.
 *
 * `getUpdateInfoAndProvider()` is typed `protected` by the library but is an
 * ordinary runtime member; the structural access reads exactly it, and is
 * logged-and-refused (fail-closed) if the library ever changes shape, not a
 * crash — electron-updater is pinned in the lockfile, so the shape is known.
 */
interface UpdateInfoAndProviderAccess {
  readonly getUpdateInfoAndProvider: () => Promise<{
    readonly provider: {
      readonly resolveFiles: (info: UpdateDownloadedEvent) => readonly {
        readonly url: URL;
      }[];
    };
  }>;
}

const resolvedArtifactUrl = async (
  updater: AutoUpdater,
  info: UpdateDownloadedEvent
): Promise<string | undefined> => {
  // SAFETY: the access surface is the library's own resolution — the only
  // authority for where the release directory is — typed as the one method
  // and shape it is used through.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above.
  const access = updater as unknown as UpdateInfoAndProviderAccess;
  const { provider } = await access.getUpdateInfoAndProvider();
  return provider.resolveFiles(info)[0]?.url.toString();
};

/**
 * The feed URL for the release an update artifact came from.
 *
 * Derived from the artifact URL `electron-updater` resolved rather than rebuilt
 * from a version: the signature has to cover the very document the updater read,
 * and the feed is published in the release directory beside the artifacts.
 */
export const feedUrlFor = (artifactUrl: string): string => {
  const url = new URL(artifactUrl);
  url.pathname = url.pathname.replace(/[^/]*$/u, FEED_FILE);
  return url.toString();
};

/**
 * The `electron-updater` facade this controller drives.
 *
 * Referenced only through the dynamic import: the value import at the top of
 * this file is the ~32 ms startup require the lazy loading exists to remove.
 */
export type AutoUpdater = (typeof import("electron-updater"))["autoUpdater"];

/**
 * What `import("electron-updater")` answers at runtime, in the shapes it takes.
 *
 * electron-updater is CommonJS and defines `autoUpdater` as a lazy getter on
 * `module.exports` (the facade is instantiated only when first read, which is
 * the other half of the lazy-load decision). `cjs-module-lexer` cannot see
 * getter-defined exports, so under the Node ESM loader — Electron main's own
 * `import()` — the namespace carries the facade only under `default`, while the
 * bundler's SSR transform and vitest's mock expose it as a direct named export.
 * The resolver accepts both: assuming either one alone silently breaks one of
 * the environments this file runs in, which is exactly how auto-update stopped
 * working in packaged builds without a single test noticing.
 */
interface UpdaterModule {
  readonly autoUpdater?: AutoUpdater;
  readonly default?: { readonly autoUpdater?: AutoUpdater } | undefined;
}

/**
 * The `electron-updater` facade from one module namespace, in either interop
 * shape.
 *
 * A namespace that carries neither shape is a load failure, not a degraded
 * mode: the caller logs it and runs on without updates rather than checking
 * with something that cannot answer.
 */
export const resolveAutoUpdater = (module: UpdaterModule): AutoUpdater => {
  const facade = module.autoUpdater ?? module.default?.autoUpdater;
  if (facade === undefined) {
    throw new Error("electron-updater resolved without an autoUpdater export");
  }
  return facade;
};

/** The production loader: the module's single dynamic import, AppImage runs only. */
const loadUpdaterModule = async (): Promise<
  typeof import("electron-updater")
> => await import("electron-updater");

/** Reads one release asset as bytes. */
const readUrl = async (url: string): Promise<Uint8Array> => {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`GET ${url} answered ${response.status}`);
  }

  return new Uint8Array(await response.arrayBuffer());
};

/**
 * Whether the release behind one downloaded update may be offered at all.
 *
 * With no pinned key nothing is checked and the log says so; with one, an
 * unreadable or unsigned feed is a refusal — a missing signature is exactly what
 * a feed someone else controls looks like.
 */
const isFeedTrusted = async (
  updater: AutoUpdater,
  info: UpdateDownloadedEvent
): Promise<boolean> => {
  // `.length` instead of `=== ""`: the pinned key is a string literal, and the
  // empty-string branch stays for a host that pins no key (tests, forks).
  if (UPDATE_FEED_PUBLIC_KEY.length === 0) {
    console.info(
      "[lounge-music] no update feed key is pinned: the feed's signature is not checked (issue #47)"
    );
    return true;
  }

  let artifact: string | undefined;
  try {
    artifact = await resolvedArtifactUrl(updater, info);
  } catch (error: unknown) {
    console.warn(
      "[lounge-music] update feed signature could not be read",
      error
    );
    return false;
  }

  if (artifact === undefined) {
    console.warn(
      "[lounge-music] update refused: the update info names no artifact"
    );
    return false;
  }

  const feedUrl = feedUrlFor(artifact);

  try {
    const [feed, signature] = await Promise.all([
      readUrl(feedUrl),
      readUrl(`${feedUrl}${FEED_SIGNATURE_SUFFIX}`),
    ]);

    return verifyFeedSignature(UPDATE_FEED_PUBLIC_KEY, feed, signature);
  } catch (error: unknown) {
    console.warn(
      "[lounge-music] update feed signature could not be read",
      error
    );
    return false;
  }
};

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
  /**
   * Verifies the feed behind a downloaded update. Defaults to the pinned
   * Ed25519 check; injected so the controller's fail-closed ordering is
   * testable without the network or real feed assets. Receives the loaded
   * facade because the default resolves the feed's release directory through
   * the updater's own provider (see {@link resolvedArtifactUrl}).
   */
  readonly isFeedTrusted?: (
    updater: AutoUpdater,
    info: UpdateDownloadedEvent
  ) => Promise<boolean>;
  /**
   * Loads `electron-updater`. Defaults to the dynamic import; injected so tests
   * can prove it stays unloaded on non-AppImage runs and observe a load
   * failure without a real module.
   */
  readonly loadUpdater?: () => Promise<typeof import("electron-updater")>;
}

export interface UpdateController {
  /** Installs the downloaded update and relaunches. No-op before a download. */
  readonly install: () => void;
  /** Same install for trusted callers (the menu): no toast time window. */
  readonly installNow: () => void;
  /** Opens the downloaded version's release notes. No-op before a download. */
  readonly openChangelog: () => void;
  readonly setCheckOnStart: (enabled: boolean) => void;
  /** Arms the session's check. Idempotent. */
  readonly start: () => void;
  /** What the settings dialog and the toast render. */
  readonly state: () => UpdateState;
}

export const createUpdateController = (
  options: UpdateControllerOptions
): UpdateController => {
  let armed = false;
  /** Whether this install can update itself at all (packaged AppImage). */
  let active = false;
  let ready: UpdateReady | null = null;
  /** When `ready` was published; `install` is only honored soon after. */
  let readyAt: number | null = null;
  /** The facade, once an AppImage run has loaded it; `null` means unloaded. */
  let updater: AutoUpdater | null = null;

  const state = (): UpdateState => ({
    checkOnStart: options.isCheckOnStart(),
    ready,
  });

  const publish = (): void => {
    options.onChange(state());
  };

  const check = async (): Promise<void> => {
    // Unloaded means not armed (unpackaged, non-AppImage, or a failed load):
    // every case in which there is nothing to check with.
    if (!active || updater === null) {
      return;
    }
    try {
      await updater.checkForUpdates();
    } catch (error: unknown) {
      // A failed check (offline, rate-limited, a GitHub hiccup) is never fatal:
      // the app is fully usable without it and the next session tries again.
      console.warn("[lounge-music] update check failed", error);
    }
  };

  /**
   * Publishes one downloaded update as `ready`, if its release verified.
   *
   * Async because verification reads two more assets; only the state it publishes
   * is visible to the toast, the menu and `install`, so nothing can act on an
   * update before this decides.
   */
  const offerReady = async (info: UpdateDownloadedEvent): Promise<void> => {
    // Only the `update-downloaded` handler calls this, and it exists only after
    // a successful load; the guard narrows for the assignment below.
    if (updater === null) {
      return;
    }
    if (!(await (options.isFeedTrusted ?? isFeedTrusted)(updater, info))) {
      // The file is already on disk and `autoInstallOnAppQuit` would install it
      // at quit without asking again, so a refusal has to turn that off as well:
      // otherwise this would only hide the button, not the problem.
      updater.autoInstallOnAppQuit = false;
      console.warn(
        `[lounge-music] update ${info.version} refused: the feed's signature did not verify`
      );
      return;
    }

    // Only a verified release may install on quit; a refused feed earlier in
    // the session must not leave a later verified download install-on-quit off.
    updater.autoInstallOnAppQuit = true;
    ready = {
      changelogUrl: changelogUrl(options.repositoryUrl, info.version),
      version: info.version,
    };
    readyAt = Date.now();
    console.info(
      `[lounge-music] update ${info.version} downloaded; it installs on quit or on restart`
    );
    publish();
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
      readyAt = Date.now();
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
    if (process.env.APPIMAGE === undefined || process.env.APPIMAGE === "") {
      console.info(
        "[lounge-music] update check skipped (not an AppImage install)"
      );
      return;
    }

    active = true;
    void activateUpdater();
  };

  /**
   * Loads `electron-updater` and finishes the arming that `start` began.
   *
   * Everything below runs only for a packaged AppImage: this is the one place
   * the library is loaded, so a deb, pacman, dev or fake-update run never pays
   * for it in startup time or RAM. A failed load is the same degraded, logged
   * outcome as a failed check.
   */
  const activateUpdater = async (): Promise<void> => {
    let module: typeof import("electron-updater");
    try {
      module = await (options.loadUpdater ?? loadUpdaterModule)();
      updater = resolveAutoUpdater(module);
    } catch (error: unknown) {
      console.warn("[lounge-music] updater could not be loaded", error);
      return;
    }
    // The controller state stays the only field; the handlers below read the
    // resolved local, so a null narrowing never rests on control flow through
    // the try above.
    const autoUpdater = resolveAutoUpdater(module);

    // Download in the background, install on quit. `autoDownload` is the
    // product decision: the update never interrupts playback, and the next
    // launch is the new version. `autoInstallOnAppQuit` starts false and flips
    // true only once a downloaded feed verifies, so a quit during the
    // verification window cannot install an unverified AppImage.
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false;

    autoUpdater.on("update-available", (info) => {
      console.info(`[lounge-music] update available: ${info.version}`);
    });
    autoUpdater.on("update-not-available", (info) => {
      console.info(`[lounge-music] up to date (${info.version})`);
    });
    autoUpdater.on("update-downloaded", (info) => {
      void offerReady(info);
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
    // The toast reaches this from the page, so a restart is honored only while
    // the announcement the toast shows is still current.
    if (readyAt === null || Date.now() - readyAt > INSTALL_WINDOW_MS) {
      console.warn(
        "[lounge-music] ignored a restart request: no update was announced recently (it still installs on quit)"
      );
      return;
    }
    installNow();
  };

  const installNow = (): void => {
    if (ready === null) {
      return;
    }
    if (options.fakeUpdateVersion !== undefined) {
      console.info("[lounge-music] FAKE UPDATE: restart to update is a no-op");
      return;
    }
    console.info(`[lounge-music] installing update ${ready.version}`);
    // `ready` is only reachable through the loaded updater, and the load is
    // only missing before or after its lifetime; either way there is nothing
    // to install.
    updater?.quitAndInstall();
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

  return { install, installNow, openChangelog, setCheckOnStart, start, state };
};
