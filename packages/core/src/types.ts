/**
 * Shared domain types for the Lounge integration layer.
 *
 * Everything here is plain data: no DOM, no Electron, no YouTube internals.
 */

export interface Thumbnail {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

/** A track identity plus the metadata the UI needs. */
export interface Track {
  readonly videoId: string;
  readonly title: string;
  readonly author: string;
  readonly lengthSeconds: number;
  readonly thumbnails: readonly Thumbnail[];
}

export interface PlayabilityStatus {
  readonly status: string;
  readonly reason: string | null;
}

/** One timed lyric line, in milliseconds from track start. */
export interface TimedLyric {
  readonly text: string;
  readonly startTimeMs: number;
}

/** Timed lyrics, wrapped so the shape matches the wire contract verbatim. */
export interface TimedLyrics {
  readonly kind: "timed";
  readonly lines: readonly TimedLyric[];
}

/** Untimed lyrics, as delivered by a description shelf. */
export interface StaticLyrics {
  readonly kind: "static";
  readonly text: string;
}

/**
 * Lyrics as the UI and the wire see them: a discriminated union, or `null`
 * when the current track has none.
 */
export type Lyrics = TimedLyrics | StaticLyrics | null;

export interface PlaybackState {
  readonly paused: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly volume: number;
}

/** Mutable-by-construction patch used while assembling playback updates. */
export interface PlaybackPatch {
  paused?: boolean;
  currentTime?: number;
  duration?: number;
  volume?: number;
}

export interface VideoHookHealth {
  readonly hooked: boolean;
  readonly lastEventAt: number | null;
}

/** Immutable snapshot of everything the UI observes. */
export interface LoungeState {
  readonly track: Track | null;
  readonly playability: PlayabilityStatus | null;
  readonly playback: PlaybackState;
  readonly queue: readonly Track[];
  readonly lyrics: Lyrics;
  readonly videoHookHealth: VideoHookHealth;
}
