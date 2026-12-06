import { z } from "zod";

/**
 * Shared wire contract for the Lounge IPC bridge.
 *
 * These schemas are the single source of truth for what may cross the process
 * boundary: `packages/core` conforms its state snapshot to
 * {@link stateSnapshotSchema} rather than redefining it, so main, preload and
 * the injected renderer script all validate against the same shape.
 *
 * Objects are strict on purpose. A field the contract does not know about is a
 * schema mismatch, and a mismatch must surface as a structured rejection
 * instead of being silently stripped on its way across.
 */

/** A non-negative, finite timestamp in seconds. */
const secondsSchema = z.number().nonnegative();

/** A 0..1 audio level, as reported by `HTMLMediaElement.volume`. */
const levelSchema = z.number().min(0).max(1);

/**
 * Standard `HTMLVideoElement` events the injected renderer script reports.
 *
 * Fields a browser cannot always supply are optional: `duration` is `NaN` for
 * live streams, and `volume` only exists once the element is hooked.
 */
export const videoEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ currentTime: secondsSchema, type: z.literal("play") }),
  z.strictObject({ currentTime: secondsSchema, type: z.literal("pause") }),
  z.strictObject({
    currentTime: secondsSchema,
    duration: secondsSchema.optional(),
    type: z.literal("timeupdate"),
  }),
  z.strictObject({
    type: z.literal("volumechange"),
    volume: levelSchema.optional(),
  }),
  z.strictObject({ currentTime: secondsSchema, type: z.literal("seeked") }),
  z.strictObject({
    duration: secondsSchema.optional(),
    type: z.literal("loadedmetadata"),
    videoId: z.string().min(1).optional(),
  }),
  z.strictObject({ type: z.literal("freshStart") }),
]);

export type VideoEvent = z.infer<typeof videoEventSchema>;

/** Whether the renderer script is attached to a video element, and why not. */
export const videoHealthSchema = z.strictObject({
  hooked: z.boolean(),
  reason: z.string().optional(),
});

export type VideoHealth = z.infer<typeof videoHealthSchema>;

export const thumbnailSchema = z.strictObject({
  height: z.int().nonnegative(),
  url: z.url(),
  width: z.int().nonnegative(),
});

export type Thumbnail = z.infer<typeof thumbnailSchema>;

export const trackSchema = z.strictObject({
  author: z.string(),
  lengthSeconds: secondsSchema,
  thumbnails: z.array(thumbnailSchema),
  title: z.string(),
  videoId: z.string().min(1),
});

export type Track = z.infer<typeof trackSchema>;

/**
 * Why the current track can or cannot be played, mirroring YouTube's
 * `playabilityStatus`: `reason` is null when there is nothing to report.
 */
export const playabilitySchema = z.strictObject({
  reason: z.string().nullable(),
  status: z.string(),
});

export type Playability = z.infer<typeof playabilitySchema>;

/** Playback position of the hooked video element. */
export const playbackSchema = z.strictObject({
  currentTime: secondsSchema,
  duration: secondsSchema,
  paused: z.boolean(),
  volume: levelSchema,
});

export type Playback = z.infer<typeof playbackSchema>;

/** Lyrics either arrive time-synced or as one static block of text. */
export const lyricsSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("timed"),
    lines: z.array(
      z.strictObject({
        startTimeMs: z.int().nonnegative(),
        text: z.string(),
      })
    ),
  }),
  z.strictObject({ kind: z.literal("static"), text: z.string() }),
]);

export type Lyrics = z.infer<typeof lyricsSchema>;

/** Liveness of the renderer hook; `lastEventAt` is epoch milliseconds. */
export const videoHookHealthSchema = z.strictObject({
  hooked: z.boolean(),
  lastEventAt: z.int().nonnegative().nullable(),
});

export type VideoHookHealth = z.infer<typeof videoHookHealthSchema>;

/**
 * The full state snapshot the main process pushes to the renderer.
 *
 * `track`, `playability` and `lyrics` are nullable because "nothing playing",
 * "nothing to report" and "no lyrics" are ordinary states, not missing data.
 */
export const stateSnapshotSchema = z.strictObject({
  lyrics: lyricsSchema.nullable(),
  playability: playabilitySchema.nullable(),
  playback: playbackSchema,
  queue: z.array(trackSchema),
  track: trackSchema.nullable(),
  videoHookHealth: videoHookHealthSchema,
});

export type StateSnapshot = z.infer<typeof stateSnapshotSchema>;
