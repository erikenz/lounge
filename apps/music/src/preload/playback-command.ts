/**
 * Playback commands applied to the standard `<video>` element.
 *
 * This is the only code in the app that WRITES to the page, and it writes only
 * standard `HTMLMediaElement` properties (`volume`, `currentTime`, `playbackRate`)
 * plus the standard `requestPictureInPicture()` method: no YouTube markup, no
 * selectors, no synthetic events. Values are clamped here as well as in the wire
 * schema, because a live element can report a `NaN` duration even when the
 * payload is valid.
 *
 * `next` / `previous` are not implemented here at all: the element has no such
 * controls, so they go through the page's own media-session handlers instead (see
 * `transport.ts`), never through YouTube's UI, which this app never scrapes.
 */

import type { PlaybackCommand } from "@lounge/ipc";
import { SPEED_MAX, SPEED_MIN } from "@lounge/ipc";

/** The slice of `HTMLVideoElement` a command may touch. */
export interface PlaybackCommandTarget {
  currentTime: number;
  readonly duration: number;
  playbackRate: number;
  /**
   * Standard picture-in-picture entry point. Absent when the element (or the
   * document) has no PiP support, hence the guard below.
   */
  readonly requestPictureInPicture?: () => Promise<unknown>;
  volume: number;
}

/** Sink for the "ignored on purpose" notification; never throws. */
export type PlaybackCommandWarn = (message: string) => void;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** `NaN` / `Infinity` from a live element count as zero. */
const finiteOrZero = (value: number): number =>
  Number.isFinite(value) ? value : 0;

/** The seekable upper bound: `duration || 0`, never negative or infinite. */
const seekCeiling = (duration: number): number =>
  Number.isFinite(duration) && duration > 0 ? duration : 0;

/**
 * Asks the element for picture-in-picture, reporting every refusal.
 *
 * `requestPictureInPicture()` rejects for ordinary reasons — the element is not
 * visible, has no video track yet, or is already in PiP — and each of those is a
 * warning, not an exception out of the preload.
 */
const requestPictureInPicture = (
  video: PlaybackCommandTarget,
  warn: PlaybackCommandWarn
): void => {
  const request = video.requestPictureInPicture;
  if (typeof request !== "function") {
    warn("picture-in-picture is not available for this video element");
    return;
  }
  try {
    Promise.resolve(request.call(video)).catch(() => {
      warn("picture-in-picture was refused (hidden, already in PiP?)");
    });
  } catch {
    warn("picture-in-picture request failed");
  }
};

/**
 * Applies one command to a video-like object.
 *
 * Anything unexpected (an unknown member, a throwing property setter) is
 * reported through `warn` instead of propagating: the preload must never break
 * the page it is hooked into.
 */
export const applyPlaybackCommand = (
  video: PlaybackCommandTarget,
  command: PlaybackCommand,
  warn: PlaybackCommandWarn
): void => {
  switch (command.type) {
    case "volume": {
      video.volume = clamp(finiteOrZero(command.value), 0, 1);
      return;
    }
    case "seek": {
      video.currentTime = clamp(
        finiteOrZero(command.seconds),
        0,
        seekCeiling(video.duration)
      );
      return;
    }
    case "speed": {
      video.playbackRate = clamp(
        finiteOrZero(command.rate),
        SPEED_MIN,
        SPEED_MAX
      );
      return;
    }
    case "pip": {
      requestPictureInPicture(video, warn);
      return;
    }
    case "next":
    case "previous": {
      warn(`playback command "${command.type}" is unused; transport owns it`);
      return;
    }
    default: {
      // Unreachable while `PlaybackCommand` stays closed; kept so a future
      // member is ignored with a warning rather than applied blindly.
      warn(`ignoring unknown playback command: ${String(command)}`);
    }
  }
};
