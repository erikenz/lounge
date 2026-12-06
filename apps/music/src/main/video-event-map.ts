/**
 * Maps the IPC wire event (`@lounge/ipc` `VideoEvent`) onto the integration
 * layer's `VideoEventPayload`.
 *
 * They are deliberately different shapes:
 * - the wire contract has a standalone `freshStart` member, because the preload
 *   reports "playback restarted from the top" as its own message;
 * - the resolver models it as a `play` event carrying `freshStart: true`, and
 *   additionally knows `ended` / `durationchange`, which the preload never sends.
 *
 * Keeping the translation here (pure, testable) leaves both packages untouched.
 */

import type { VideoEventPayload } from "@lounge/core";
import type { VideoEvent as WireVideoEvent } from "@lounge/ipc";

export const toCoreVideoEvent = (event: WireVideoEvent): VideoEventPayload => {
  switch (event.type) {
    case "play": {
      return { currentTime: event.currentTime, paused: false, type: "play" };
    }
    case "pause": {
      return { currentTime: event.currentTime, paused: true, type: "pause" };
    }
    case "timeupdate": {
      return event.duration === undefined
        ? { currentTime: event.currentTime, type: "timeupdate" }
        : {
            currentTime: event.currentTime,
            duration: event.duration,
            type: "timeupdate",
          };
    }
    case "volumechange": {
      return event.volume === undefined
        ? { type: "volumechange" }
        : { type: "volumechange", volume: event.volume };
    }
    case "seeked": {
      return { currentTime: event.currentTime, type: "seeked" };
    }
    case "loadedmetadata": {
      return event.duration === undefined
        ? { type: "loadedmetadata" }
        : { duration: event.duration, type: "loadedmetadata" };
    }
    case "freshStart": {
      // No `currentTime`: the play event that preceded this already carried the
      // real position, and the resolver only needs the fresh-start flag.
      return { freshStart: true, paused: false, type: "play" };
    }
    default: {
      // `VideoEvent` is a closed union, so this branch is unreachable today; it
      // keeps the mapping total if the wire contract ever grows an event.
      throw new Error(`unsupported video event: ${String(event)}`);
    }
  }
};
