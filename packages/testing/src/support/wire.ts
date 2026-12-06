import type {
  Lyrics,
  LoungeState,
  Track,
  VideoEventPayload,
} from "@lounge/core";
import type {
  Lyrics as WireLyrics,
  StateSnapshot,
  Track as WireTrack,
  VideoEvent as WireVideoEvent,
} from "@lounge/ipc";

/**
 * Mapping from `@lounge/core` domain values to the `@lounge/ipc` wire contract.
 *
 * The bridge is the seam where the two packages must agree, so the mapping is
 * explicit: each adapter below either produces a value the zod schema accepts or
 * fails the contract test. Read-only arrays are copied because the wire schema
 * (and `JSON.stringify`) deal in mutable arrays.
 */

const toWireTrack = (track: Track): WireTrack => ({
  author: track.author,
  lengthSeconds: track.lengthSeconds,
  thumbnails: track.thumbnails.map((thumbnail) => ({
    height: thumbnail.height,
    url: thumbnail.url,
    width: thumbnail.width,
  })),
  title: track.title,
  videoId: track.videoId,
});

/** `HTMLMediaElement.volume` is 0..1; anything else is clamped at the seam. */
const clampLevel = (volume: number): number => Math.min(1, Math.max(0, volume));

/**
 * The wire form of lyrics.
 *
 * Core already mirrors `lyricsSchema` verbatim (`{ kind: "timed", lines }` |
 * `{ kind: "static", text }` | `null`), so this is an explicit pass-through.
 * The line array is still copied because the wire schema deals in mutable
 * arrays.
 */
export const toWireLyrics = (lyrics: Lyrics): WireLyrics | null => {
  if (lyrics === null) {
    return null;
  }
  if (lyrics.kind === "timed") {
    return {
      kind: "timed",
      lines: lyrics.lines.map((line) => ({
        startTimeMs: line.startTimeMs,
        text: line.text,
      })),
    };
  }
  return { kind: "static", text: lyrics.text };
};

/** A full snapshot in the shape `stateSnapshotSchema` validates. */
export const toWireSnapshot = (state: LoungeState): StateSnapshot => ({
  lyrics: toWireLyrics(state.lyrics),
  playability:
    state.playability === null
      ? null
      : { reason: state.playability.reason, status: state.playability.status },
  playback: {
    currentTime: state.playback.currentTime,
    duration: state.playback.duration,
    paused: state.playback.paused,
    volume: clampLevel(state.playback.volume),
  },
  queue: state.queue.map(toWireTrack),
  track: state.track === null ? null : toWireTrack(state.track),
  videoHookHealth: {
    hooked: state.videoHookHealth.hooked,
    lastEventAt: state.videoHookHealth.lastEventAt,
  },
});

const currentTimeOf = (event: VideoEventPayload): number =>
  typeof event.currentTime === "number" && Number.isFinite(event.currentTime)
    ? Math.max(0, event.currentTime)
    : 0;

const durationOf = (
  event: VideoEventPayload
): { duration?: number } | Record<string, never> =>
  typeof event.duration === "number" &&
  Number.isFinite(event.duration) &&
  event.duration >= 0
    ? { duration: event.duration }
    : {};

/**
 * Translates one core video event into the renderer→main wire payloads.
 *
 * `@lounge/core` types a fresh start as a FLAG on `play`; the wire contract has a
 * separate `freshStart` event, so one core event may produce two payloads.
 * Core-only types the wire union does not carry are folded onto their nearest
 * equivalent: `ended` reports as `pause`, `durationchange` as `loadedmetadata`.
 */
export const toWireVideoEvents = (
  event: VideoEventPayload
): readonly WireVideoEvent[] => {
  switch (event.type) {
    case "play": {
      const play: WireVideoEvent = {
        currentTime: currentTimeOf(event),
        type: "play",
      };
      return event.freshStart === true
        ? [play, { type: "freshStart" }]
        : [play];
    }
    case "pause":
    case "ended": {
      return [{ currentTime: currentTimeOf(event), type: "pause" }];
    }
    case "timeupdate": {
      return [
        {
          currentTime: currentTimeOf(event),
          ...durationOf(event),
          type: "timeupdate",
        },
      ];
    }
    case "seeked": {
      return [{ currentTime: currentTimeOf(event), type: "seeked" }];
    }
    case "loadedmetadata":
    case "durationchange": {
      return [{ ...durationOf(event), type: "loadedmetadata" }];
    }
    case "volumechange": {
      return [
        typeof event.volume === "number" && Number.isFinite(event.volume)
          ? { type: "volumechange", volume: clampLevel(event.volume) }
          : { type: "volumechange" },
      ];
    }
    default: {
      return [];
    }
  }
};
