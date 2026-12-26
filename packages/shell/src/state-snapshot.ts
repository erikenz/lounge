/**
 * Snapshot adapter: integration-core state -> `@lounge/ipc` wire contract.
 *
 * The two shapes are close but not identical (see README/report):
 * - core lyrics already match the wire contract, so they pass through verbatim;
 * - the wire schema is strict and demands finite, non-negative numbers, integer
 *   thumbnail dimensions and absolute URLs, while core passes through raw YTM
 *   values (protocol-relative thumbnails, `NaN` media durations).
 *
 * Everything is normalised here so a valid snapshot always crosses the boundary;
 * nothing is silently invented.
 */

import type {
  LoungeState,
  Lyrics as CoreLyrics,
  Track as CoreTrack,
} from "@lounge/core";
import type {
  Lyrics as WireLyrics,
  StateSnapshot,
  Thumbnail as WireThumbnail,
  Track as WireTrack,
} from "@lounge/ipc";

/** Seconds on the wire: finite and >= 0 (`NaN`/`Infinity` from media -> 0). */
const toSeconds = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
};

const toLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

const toDimension = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value);
};

/**
 * Absolute http(s) URL, or null.
 *
 * Exported because every adapter that has to hand a URL to something outside the
 * app (the wire snapshot, MPRIS `artUrl`) needs the same answer to "is this a
 * URL that will actually load".
 */
export const toAbsoluteUrl = (value: string): string | null => {
  const candidate = value.startsWith("//") ? `https:${value}` : value;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
};

const toWireThumbnail = (
  thumbnail: CoreTrack["thumbnails"][number]
): WireThumbnail | null => {
  const url = toAbsoluteUrl(thumbnail.url);
  if (url === null) {
    return null;
  }
  return {
    height: toDimension(thumbnail.height),
    url,
    width: toDimension(thumbnail.width),
  };
};

const isPresent = <T>(value: T | null): value is T => value !== null;

const toWireTrack = (track: CoreTrack): WireTrack | null => {
  if (track.videoId.length === 0) {
    return null;
  }
  return {
    author: track.author,
    lengthSeconds: toSeconds(track.lengthSeconds),
    thumbnails: track.thumbnails.map(toWireThumbnail).filter(isPresent),
    title: track.title,
    videoId: track.videoId,
  };
};

const toWireLyrics = (lyrics: CoreLyrics): WireLyrics | null => {
  if (lyrics === null || lyrics.kind !== "timed") {
    return lyrics;
  }
  // The wire schema demands integer milliseconds; round like every other time
  // value this adapter normalises instead of trusting core to emit integers.
  return {
    kind: "timed",
    lines: lyrics.lines.map((line) => ({
      ...line,
      startTimeMs: Math.round(line.startTimeMs),
    })),
  };
};

/** Epoch milliseconds on the wire: integer, non-negative, or null. */
const toTimestamp = (value: number | null): number | null => {
  if (value === null || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value);
};

export const toStateSnapshot = (state: LoungeState): StateSnapshot => ({
  lyrics: toWireLyrics(state.lyrics),
  playability:
    state.playability === null
      ? null
      : { reason: state.playability.reason, status: state.playability.status },
  playback: {
    currentTime: toSeconds(state.playback.currentTime),
    duration: toSeconds(state.playback.duration),
    paused: state.playback.paused,
    volume: toLevel(state.playback.volume),
  },
  queue: state.queue.map(toWireTrack).filter(isPresent),
  track: state.track === null ? null : toWireTrack(state.track),
  videoHookHealth: {
    hooked: state.videoHookHealth.hooked,
    lastEventAt: toTimestamp(state.videoHookHealth.lastEventAt),
  },
});
