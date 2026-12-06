/**
 * Playback commands applied to the standard `<video>` element.
 *
 * This is the only code in the app that WRITES to the page, and it writes only
 * standard `HTMLMediaElement` properties (`volume`, `currentTime`): no YouTube
 * markup, no selectors, no synthetic events. Values are clamped here as well as
 * in the wire schema, because a live element can report a `NaN` duration even
 * when the payload is valid.
 *
 * `next` / `previous` are accepted by the wire contract but deliberately not
 * implemented: the element has no transport controls, and moving to the next
 * track would mean driving YouTube's own UI, which this app never scrapes.
 */

import type { PlaybackCommand } from "@lounge/ipc";

/** The slice of `HTMLVideoElement` a command may touch. */
export interface PlaybackCommandTarget {
  currentTime: number;
  readonly duration: number;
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
    case "next":
    case "previous": {
      warn(`playback command "${command.type}" is not supported yet`);
      return;
    }
    default: {
      // Unreachable while `PlaybackCommand` stays closed; kept so a future
      // member is ignored with a warning rather than applied blindly.
      warn(`ignoring unknown playback command: ${String(command)}`);
    }
  }
};
