import type { StateSnapshot, Track, VideoEvent } from "../schemas";

/** A plausible track, shaped exactly as the YouTube Music thumbnails are. */
export const sampleTrack: Track = {
  author: "Hikaru Utada",
  lengthSeconds: 254,
  thumbnails: [
    {
      height: 202,
      url: "https://lh3.googleusercontent.com/sample-cover.jpg",
      width: 202,
    },
  ],
  title: "Simple And Clean",
  videoId: "sampleVideoId01",
};

/** A fully populated snapshot: the happy path for every state channel. */
export const sampleSnapshot: StateSnapshot = {
  lyrics: {
    kind: "timed",
    lines: [
      { startTimeMs: 0, text: "When you walk away" },
      { startTimeMs: 4200, text: "You don't hear me say" },
    ],
  },
  playability: { reason: null, status: "OK" },
  playback: { currentTime: 12.5, duration: 254, paused: false, volume: 0.85 },
  queue: [sampleTrack],
  track: sampleTrack,
  videoHookHealth: { hooked: true, lastEventAt: 1_700_000_000_000 },
};

/** The idle snapshot: nothing playing, no lyrics, hook not attached yet. */
export const emptySnapshot: StateSnapshot = {
  lyrics: null,
  playability: null,
  playback: { currentTime: 0, duration: 0, paused: true, volume: 0.5 },
  queue: [],
  track: null,
  videoHookHealth: { hooked: false, lastEventAt: null },
};

export const sampleVideoEvent: VideoEvent = {
  currentTime: 12.5,
  type: "timeupdate",
};
