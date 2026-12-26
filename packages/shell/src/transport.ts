/**
 * Transport commands (`main->renderer`) applied WITHOUT touching the page's UI.
 *
 * Two paths, in this order:
 *
 * 1. the media-session handler the page registered for that action
 *    ({@link MediaSessionCapture}) — the page performs the move itself;
 * 2. for `play` / `pause` only, the standard `<video>` element methods when no
 *    handler is recorded.
 *
 * `next` / `previous` have no element method, so without a recorded handler they
 * are simply unavailable: this app never clicks YouTube's buttons. That case is
 * logged once per call and otherwise does nothing — there is no return channel
 * from a `main->renderer` subscription to report it on, and inventing a report
 * channel for it would say nothing the main process can act on.
 */

import type { TransportCommand } from "@lounge/ipc";

import type { MediaSessionActionName } from "./media-session-actions";
import type { PlaybackCommandWarn } from "./playback-command";

/** The slice of `HTMLVideoElement` the fallback path touches. */
export interface TransportVideoTarget {
  readonly pause: () => unknown;
  readonly play: () => unknown;
}

/** Wire action to the media-session action that serves it. */
const SESSION_ACTION_OF: Readonly<
  Record<TransportCommand["action"], MediaSessionActionName>
> = {
  next: "nexttrack",
  pause: "pause",
  play: "play",
  previous: "previoustrack",
};

const sessionActionOf = (
  action: TransportCommand["action"]
): MediaSessionActionName => SESSION_ACTION_OF[action];

/** What {@link applyTransportCommand} may act on; either half may be absent. */
export interface TransportTargets {
  /**
   * Asks the page for one action and reports whether it had a handler for it.
   *
   * Injected rather than imported: the request crosses into the page's world, and
   * keeping it a parameter is what lets the decision logic be tested on its own.
   */
  readonly page: ((action: MediaSessionActionName) => boolean) | null;
  readonly video: TransportVideoTarget | null;
}

/**
 * Applies one transport command, reporting instead of throwing.
 *
 * `play` may still be refused by the page's autoplay policy: the returned
 * promise rejects, and that rejection is a warning, never an unhandled one.
 */
export const applyTransportCommand = (
  command: TransportCommand,
  targets: TransportTargets,
  warn: PlaybackCommandWarn
): void => {
  const { action } = command;

  const { page, video } = targets;

  if (page?.(sessionActionOf(action)) === true) {
    return;
  }

  if (action !== "play" && action !== "pause") {
    warn(
      `transport "${action}" unavailable: the page registered no media-session handler`
    );
    return;
  }

  if (video === null) {
    warn(`no video element hooked; dropped "${action}" transport command`);
    return;
  }

  try {
    const applied = action === "play" ? video.play() : video.pause();
    Promise.resolve(applied).catch(() => {
      warn(`the page refused "${action}"`);
    });
  } catch {
    warn(`could not apply "${action}" transport command`);
  }
};
