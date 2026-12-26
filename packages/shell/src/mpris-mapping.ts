/**
 * Pure MPRIS mapping: `core.store` snapshot -> the values the D-Bus interfaces
 * advertise.
 *
 * Everything here is data in, data out: no D-Bus, no Electron. The bus wiring
 * in `mpris.ts` only reads these values when a client asks for a property and
 * compares them to emit `PropertiesChanged`, which is the part that cannot be
 * unit-tested without a session bus.
 *
 * MPRIS is unit-typed in microseconds; the store is in seconds. Everything the
 * store may hand over raw (a `NaN` duration, a negative position, a
 * protocol-relative thumbnail) is normalised here, the same way the wire
 * snapshot adapter does it.
 */

import type { LoungeState, Track } from "@lounge/core";

import { toAbsoluteUrl } from "./state-snapshot";

/** MPRIS times are microseconds; the store is in seconds. */
const MICROS_PER_SECOND = 1_000_000;

/**
 * Track id of the current track. The app plays exactly one track at a time, so
 * the id is a constant: MPRIS only requires a valid (unique) object path, and
 * clients watch the `Metadata` property rather than the id to notice a change.
 */
export const MPRIS_TRACK_PATH = "/org/mpris/MediaPlayer2/lounge/track/1";

/** The object path MPRIS reserves for "nothing loaded". */
export const MPRIS_NO_TRACK_PATH = "/org/mpris/MediaPlayer2/TrackList/NoTrack";

export type MprisPlaybackStatus = "Paused" | "Playing";

/** What `Metadata` carries, in the shape the interface needs to build variants. */
export interface MprisMetadata {
  /** `mpris:artUrl`; absent (not empty) when the track has no usable thumbnail. */
  readonly artUrl: string | null;
  /** `xesam:artist`; empty when no track is loaded. */
  readonly artists: readonly string[];
  /** `mpris:length` in microseconds. */
  readonly lengthMicros: number;
  /** `xesam:title`; empty when no track is loaded. */
  readonly title: string;
  /** `mpris:trackid`. */
  readonly trackId: string;
}

/**
 * What the player can actually do right now.
 *
 * Every command the app accepts is a message to a live music window, so a
 * capability is only ever claimed while one exists (the transport seam's own
 * targeting rule), and a seek additionally needs something to seek in.
 */
export interface MprisCapabilities {
  readonly canGoNext: boolean;
  readonly canGoPrevious: boolean;
  readonly canPause: boolean;
  readonly canPlay: boolean;
  readonly canSeek: boolean;
}

export interface MprisProperties {
  readonly capabilities: MprisCapabilities;
  readonly metadata: MprisMetadata;
  readonly playbackStatus: MprisPlaybackStatus;
  /** `Position` in microseconds. */
  readonly positionMicros: number;
  readonly volume: number;
}

/** Seconds -> microseconds, rounded, never negative or non-finite. */
export const toMicros = (seconds: number): number => {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.round(seconds * MICROS_PER_SECOND);
};

/**
 * Microseconds -> seconds.
 *
 * The sign is preserved: `Seek` takes a negative offset to rewind. `dbus-next`
 * hands an `int64` over as a bigint, so both shapes are accepted.
 */
export const fromMicros = (micros: number | bigint): number => {
  if (typeof micros === "bigint") {
    return Number(micros) / MICROS_PER_SECOND;
  }
  if (!Number.isFinite(micros)) {
    return 0;
  }
  return micros / MICROS_PER_SECOND;
};

/** `HTMLMediaElement` and MPRIS agree on a 0..1 level. */
export const clampLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

/**
 * The largest thumbnail's absolute URL, or null.
 *
 * Largest by area, first one wins a tie: shells render `artUrl` as the full
 * player art, so the biggest frame is the one worth sending. A relative or
 * non-HTTP candidate is dropped rather than sent as something a shell would
 * fail to load.
 */
export const largestThumbnailUrl = (track: Track | null): string | null => {
  if (track === null) {
    return null;
  }
  let best: { readonly area: number; readonly url: string } | undefined;
  for (const thumbnail of track.thumbnails) {
    const url = toAbsoluteUrl(thumbnail.url);
    if (url === null) {
      continue;
    }
    const width = Number.isFinite(thumbnail.width) ? thumbnail.width : 0;
    const height = Number.isFinite(thumbnail.height) ? thumbnail.height : 0;
    const area = width * height;
    if (best === undefined || area > best.area) {
      best = { area, url };
    }
  }
  return best?.url ?? null;
};

const toMetadata = (state: LoungeState): MprisMetadata => {
  const { track } = state;
  if (track === null) {
    return {
      artUrl: null,
      artists: [],
      lengthMicros: 0,
      title: "",
      trackId: MPRIS_NO_TRACK_PATH,
    };
  }
  // The page reports one artist string (YouTube Music's own line), so the
  // array MPRIS wants holds exactly that one entry.
  const artist = track.author.trim();
  return {
    artUrl: largestThumbnailUrl(track),
    artists: artist.length === 0 ? [] : [artist],
    lengthMicros: toMicros(track.lengthSeconds),
    title: track.title,
    trackId: MPRIS_TRACK_PATH,
  };
};

/**
 * Maps one snapshot to every property the player interface exposes.
 *
 * `transportAvailable` is the caller's answer to "is there a live music window
 * that would receive a command", i.e. the transport seam's own targeting rule;
 * with no such window every command would be dropped, so nothing is claimed.
 */
export const toMprisProperties = (
  state: LoungeState,
  transportAvailable: boolean,
  // Precomputed metadata, when the caller already knows the track and the
  // duration have not moved: `toMetadata` re-parses thumbnails on every call,
  // which a `timeupdate` tick must not repeat.
  metadata?: MprisMetadata
): MprisProperties => {
  const seekable = transportAvailable && state.playback.duration > 0;
  return {
    capabilities: {
      canGoNext: transportAvailable,
      canGoPrevious: transportAvailable,
      canPause: transportAvailable,
      canPlay: transportAvailable,
      canSeek: seekable,
    },
    metadata: metadata ?? toMetadata(state),
    playbackStatus: state.playback.paused ? "Paused" : "Playing",
    positionMicros: toMicros(state.playback.currentTime),
    volume: clampLevel(state.playback.volume),
  };
};
