/**
 * `transport-command` delivery: the app half of the plugin transport seam.
 *
 * A plugin says "play" / "pause" / "next" / "previous"; this module turns that
 * into one validated `main->renderer` command aimed at the music window, where
 * the preload hands it to the page's own media-session handler. Nothing here
 * touches the page.
 *
 * Only the music page is a target. An overlay is a `data:` document and the
 * settings/debug windows are `file:` pages: neither has a media session to hand
 * the command to, so the origin filter is what keeps a command from being sent
 * into a window that would silently drop it.
 *
 * Electron-free on purpose: the caller passes the windows, which keeps the
 * targeting rules unit-testable without a browser process.
 */
import type { IpcSenderLike, MainBridge, TransportAction } from "@lounge/ipc";

import type { WatchChannels } from "../../shared/channels";
import { isYouTubeUrl } from "../../shared/youtube-origin";

/** The slice of a `BrowserWindow` a transport command needs. */
export interface TransportWindowLike {
  readonly isDestroyed: () => boolean;
  readonly webContents: IpcSenderLike & {
    readonly getURL: () => string;
    readonly isDestroyed: () => boolean;
  };
}

/**
 * Whether this window is a transport target right now.
 *
 * The one targeting rule the app has: a live window whose renderer is alive and
 * which still shows the music page. Exported because anything that offers a
 * transport command to the outside world (this module, MPRIS) must claim a
 * capability only while a command would actually land somewhere.
 *
 * The page is compared by parsed origin ({@link isYouTubeUrl}), exactly like the
 * snapshot rule: a URL prefix would accept `music.youtube.com.evil.test`, and a
 * media key press would then drive somebody else's page.
 */
export const isTransportTarget = (window: TransportWindowLike): boolean =>
  !(window.isDestroyed() || window.webContents.isDestroyed()) &&
  isYouTubeUrl(window.webContents.getURL());

/**
 * Sends one transport command to every live music window.
 *
 * A destroyed window (or one whose renderer is gone) is skipped rather than
 * thrown on: teardown races window destruction on the quit path. Returns how
 * many windows the bridge accepted the command for, so a caller can tell "no
 * music window" from "rejected payload" without a second lookup.
 */
export const sendTransportCommand = (
  bridge: Pick<MainBridge<WatchChannels>, "send">,
  windows: Iterable<TransportWindowLike>,
  action: TransportAction
): number => {
  let delivered = 0;

  for (const window of windows) {
    if (!isTransportTarget(window)) {
      continue;
    }
    try {
      const result = bridge.send(window.webContents, "transport-command", {
        action,
      });
      if (result.ok) {
        delivered += 1;
      } else {
        console.warn(
          "[lounge-watch] transport command rejected",
          result.error.code,
          result.error.message
        );
      }
    } catch (error: unknown) {
      console.warn("[lounge-watch] transport command failed", error);
    }
  }

  return delivered;
};
