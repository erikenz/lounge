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
import { isMusicUrl } from "../shared/music-origin";

/** Our own renderer pages (`file:`) and overlay panels (`data:`). */
const OWN_PAGE_PREFIXES = ["file://", "data:"] as const;

/** The slice of a `BrowserWindow` the targeting rule and the push helpers need. */
export interface SnapshotWindowLike {
  readonly isDestroyed: () => boolean;
  readonly webContents: {
    readonly getURL: () => string;
    readonly isDestroyed: () => boolean;
    /** Used by the push-on-load helpers; only their one channel. */
    readonly on: (channel: "did-finish-load", listener: () => void) => void;
    /** The bridge's one-way push; `IpcSenderLike` minus the unknowns. */
    readonly send: (channel: string, payload: unknown) => void;
  };
}

/**
 * Whether a document URL is one a snapshot may reach: one of ours — a local
 * `file:` page from our bundle or a `data:` overlay document — or the music
 * origin.
 *
 * The music page is compared by origin, not by prefix ({@link isMusicUrl}): a
 * prefix check would accept `https://music.youtube.com.evil.test/`, which is
 * precisely the case a targeting rule exists to refuse. A URL that does not parse
 * is not a target.
 */
export const isSnapshotDocumentUrl = (url: string): boolean => {
  if (OWN_PAGE_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return true;
  }

  return isMusicUrl(url);
};

/**
 * Whether this window should receive state snapshots right now.
 *
 * Three conditions, all of them cheap: the window is alive, its renderer is
 * alive, and the document it shows passes {@link isSnapshotDocumentUrl}.
 */
export const isSnapshotTarget = (window: SnapshotWindowLike): boolean => {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return false;
  }

  return isSnapshotDocumentUrl(window.webContents.getURL());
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
