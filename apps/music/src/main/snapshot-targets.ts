/**
 * `state-snapshot` delivery: which windows receive the pushed state.
 *
 * Every window the app opens runs the same sandboxed preload, so every window
 * can subscribe to `state-snapshot` and render live state from it (the debug
 * overlay does, a plugin panel does, the settings window may). What a window
 * must NOT be is somebody else's page: a window that has drifted to a foreign
 * origin (a navigation, a redirect the app did not steer) is not a snapshot
 * target, and neither is a window whose renderer is already gone during the quit
 * path.
 *
 * Electron-free on purpose, like `./transport`: the caller passes the windows,
 * which keeps the targeting rule unit-testable without a browser process.
 */

/** Origin of the music page; the only remote document the app ever snapshots. */
const MUSIC_ORIGIN = "https://music.youtube.com";

/** Our own renderer pages (`file:`) and overlay panels (`data:`). */
const OWN_PAGE_PREFIXES = ["file://", "data:"] as const;

/** The slice of a `BrowserWindow` the targeting rule needs. */
export interface SnapshotWindowLike {
  readonly isDestroyed: () => boolean;
  readonly webContents: {
    readonly getURL: () => string;
    readonly isDestroyed: () => boolean;
  };
}

/**
 * Whether this window should receive state snapshots right now.
 *
 * Three conditions, all of them cheap: the window is alive, its renderer is
 * alive, and the document it shows is one of ours — the music page, a local
 * `file:` page from our bundle, or a `data:` overlay document.
 *
 * The music page is compared by origin, not by prefix: a prefix check would
 * accept `https://music.youtube.com.evil.test/`, which is precisely the case a
 * targeting rule exists to refuse. A URL that does not parse is not a target.
 */
export const isSnapshotTarget = (window: SnapshotWindowLike): boolean => {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return false;
  }
  const url = window.webContents.getURL();

  if (OWN_PAGE_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return true;
  }

  try {
    return new URL(url).origin === MUSIC_ORIGIN;
  } catch {
    return false;
  }
};

/**
 * The windows a snapshot push should reach, in the order they were given.
 *
 * Filtered, not mapped: a window that is not a target is simply not sent to. An
 * `about:blank` window (created, not yet loaded) falls out here and picks up the
 * snapshot that is pushed when its document finishes loading.
 */
export const selectSnapshotTargets = <TWindow extends SnapshotWindowLike>(
  windows: Iterable<TWindow>
): readonly TWindow[] => [...windows].filter(isSnapshotTarget);
