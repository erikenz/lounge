/**
 * Now-playing resolver — the heart of the integration layer.
 *
 * Authority order (strongest first):
 * 1. `player/heartbeat` request bodies: plain JSON `{videoId, sequenceNumber}`
 *    reporting audio that is actually playing. Fire ~3s after a skip, then
 *    every ~60s. Used as the authoritative corrector.
 * 2. Fresh start + duration match: the element starting a track from its very
 *    beginning (a `play` with `currentTime < 1`, flagged as `freshStart` by the
 *    renderer — or any event reporting a position inside the first second,
 *    since a page reload can swallow that `play`). Match the video element's
 *    duration against recently observed player facts (|delta| <= 1s). Resolves
 *    a skip in well under a second, ignores prefetches (different durations)
 *    and handles repeat-restarts (same track).
 * 3. `/next` non-continuation first item: weak anchor, only used when nothing
 *    else is known.
 *
 * The URL `v` parameter is NEVER consulted: it updates before audio switches.
 *
 * The resolver is clock-free and pure-ish: it consumes events and returns
 * effects. It keeps no timers and calls no clock; timestamps come from callers.
 */

import { heartbeatVideoId } from "../cdp/endpoints";
import type {
  NetworkRequestEvent,
  NetworkResponseEvent,
} from "../cdp/network-events";
import type { JsonValue } from "../json";
import { hasLyricsRenderer, parseBrowseLyrics } from "../parse/parse-lyrics";
import type { ParsedLyrics } from "../parse/parse-lyrics";
import { MAX_QUEUE_ITEMS, parseNext } from "../parse/parse-next";
import { parsePlayer } from "../parse/parse-player";
import { parseTranscript } from "../parse/parse-transcript";
import type { Lyrics, PlayabilityStatus, PlaybackPatch, Track } from "../types";
import {
  createRecentTracks,
  TRACK_DURATION_TOLERANCE_SECONDS,
} from "./recent-tracks";
import type { RecentTracks } from "./recent-tracks";

export type VideoEventType =
  | "play"
  | "pause"
  | "timeupdate"
  | "volumechange"
  | "seeked"
  | "loadedmetadata"
  | "durationchange"
  | "ended";

/** A normalised video element event as delivered to the resolver. */
export interface VideoEvent {
  readonly type: VideoEventType;
  readonly at: number;
  readonly currentTime?: number;
  readonly duration?: number;
  readonly paused?: boolean;
  readonly volume?: number;
  /** Set when the renderer observed `play` with `currentTime < 1`. */
  readonly freshStart?: boolean;
}

/** What a `VideoEventSource` emits; the integration core stamps `at`. */
export type VideoEventPayload = Omit<VideoEvent, "at"> & {
  readonly at?: number;
};

/**
 * The renderer-side seam: play/pause/timeupdate/volumechange/seeked/
 * loadedmetadata plus the `freshStart` flag. Nothing DOM-shaped leaks through.
 */
export interface VideoEventSource {
  subscribe: (handler: (event: VideoEventPayload) => void) => () => void;
}

export type TrackChangeReason =
  | "heartbeat"
  | "duration-match"
  | "queue-anchor"
  | "initial";

export type ResolverEffect =
  | {
      readonly type: "track";
      readonly track: Track;
      readonly reason: TrackChangeReason;
    }
  | { readonly type: "playback"; readonly playback: PlaybackPatch }
  | { readonly type: "queue"; readonly queue: readonly Track[] }
  | { readonly type: "lyrics"; readonly lyrics: Lyrics }
  | {
      readonly type: "playability";
      readonly playability: PlayabilityStatus | null;
    }
  | {
      readonly type: "hook-health";
      readonly hooked: boolean;
      readonly lastEventAt: number | null;
    };

export interface NowPlayingResolverOptions {
  readonly recentTracks?: RecentTracks;
  readonly durationToleranceSeconds?: number;
}

export interface NowPlayingResolver {
  handleVideoEvent: (event: VideoEvent) => ResolverEffect[];
  handleInitialPlayerResponse: (
    responseJson: JsonValue,
    expectedVideoId?: string
  ) => ResolverEffect[];
  handleRequest: (event: NetworkRequestEvent) => ResolverEffect[];
  handleResponse: (event: NetworkResponseEvent) => ResolverEffect[];
  getCurrentVideoId: () => string | null;
  getQueue: () => readonly Track[];
  getRecentTracks: () => RecentTracks;
}

const playabilityEquals = (
  left: PlayabilityStatus | null,
  right: PlayabilityStatus | null
): boolean => {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return left.status === right.status && left.reason === right.reason;
};

const mergeQueue = (
  existing: readonly Track[],
  incoming: readonly Track[]
): Track[] => {
  const seen = new Set(existing.map((item) => item.videoId));
  const merged = [...existing];
  for (const item of incoming) {
    if (seen.has(item.videoId)) {
      continue;
    }
    seen.add(item.videoId);
    merged.push(item);
  }
  return merged;
};

const toStoreLyrics = (parsed: ParsedLyrics): Lyrics => {
  if (parsed.kind === "timed") {
    return { kind: "timed", lines: [...parsed.lines] };
  }
  if (parsed.kind === "static") {
    return parsed.lyrics;
  }
  return null;
};

const toPlaybackPatch = (event: VideoEvent): PlaybackPatch => {
  const patch: PlaybackPatch = {};
  if (typeof event.paused === "boolean") {
    patch.paused = event.paused;
  }
  if (event.type === "play") {
    patch.paused = false;
  }
  if (event.type === "pause" || event.type === "ended") {
    patch.paused = true;
  }
  if (
    typeof event.currentTime === "number" &&
    Number.isFinite(event.currentTime)
  ) {
    patch.currentTime = event.currentTime;
  }
  if (
    typeof event.duration === "number" &&
    Number.isFinite(event.duration) &&
    event.duration > 0
  ) {
    patch.duration = event.duration;
  }
  if (typeof event.volume === "number" && Number.isFinite(event.volume)) {
    patch.volume = event.volume;
  }
  return patch;
};

/** Positions below this are "at the start of the track", not "mid-track". */
const TRACK_START_POSITION_SECONDS = 1;

/**
 * How many in-flight lyrics requests are remembered by request id.
 *
 * A lyrics response (`get_transcript`, `get_lyrics` or a `browse` carrying the
 * lyrics surface) names no video, so the only honest way to attribute it is the
 * track that was current when the request went out: the lyrics panel is opened
 * for what is playing. A handful of slots covers a user clicking through tracks
 * while panels load, and bounds the memory either way.
 */
const PENDING_LYRICS_CAPACITY = 8;

/** Records the current track as the owner of an in-flight lyrics request. */
const rememberRequestOwner = (
  owners: Map<string, string>,
  requestId: string,
  currentVideoId: string | null
): void => {
  // Without a current track there is no owner to record, and an unrecorded
  // request is treated as belonging to whatever is playing when it returns.
  if (currentVideoId === null) {
    return;
  }
  owners.set(requestId, currentVideoId);
  while (owners.size > PENDING_LYRICS_CAPACITY) {
    const oldest = owners.keys().next().value;
    if (oldest === undefined) {
      return;
    }
    owners.delete(oldest);
  }
};

/** Forgets a request and returns the track it was issued for, if seen going out. */
const takeRequestOwner = (
  owners: Map<string, string>,
  requestId: string
): string | undefined => {
  const owner = owners.get(requestId);
  owners.delete(requestId);
  return owner;
};

/**
 * Whether the element is starting a track from the top.
 *
 * The renderer reports `freshStart` as its own message after `play`, but a full
 * page load (or the re-attach gap that follows an SPA navigation) can drop it:
 * the element is already playing by the time the renderer hooks it, so neither
 * `play` nor `freshStart` is ever delivered and the resolver would keep the
 * previous track forever. A playing element positioned inside the first second
 * of a track is the same fact, so it is read from any event.
 *
 * Events from a paused element are excluded: a page that loads paused is not
 * evidence that a different track started.
 */
const startsFromTop = (event: VideoEvent): boolean => {
  if (event.freshStart === true) {
    return true;
  }
  if (event.paused === true) {
    return false;
  }
  return (
    typeof event.currentTime === "number" &&
    Number.isFinite(event.currentTime) &&
    event.currentTime < TRACK_START_POSITION_SECONDS
  );
};

export const createNowPlayingResolver = (
  options: NowPlayingResolverOptions = {}
): NowPlayingResolver => {
  const recentTracks = options.recentTracks ?? createRecentTracks();
  const toleranceSeconds =
    options.durationToleranceSeconds ?? TRACK_DURATION_TOLERANCE_SECONDS;

  let currentVideoId: string | null = null;
  let awaitingDurationMatch = false;
  let queue: Track[] = [];
  let queueSignature = "";
  let lyrics: Lyrics = null;
  /** Video id per in-flight `get_transcript` request id, oldest first. */
  const transcriptOwners = new Map<string, string>();
  /** Video id per in-flight `get_lyrics`/`browse` request id, oldest first. */
  const lyricsOwners = new Map<string, string>();
  /**
   * The app-level status, i.e. the status of the CURRENT track. It is always
   * read from that track's fact, never from whichever response arrived last.
   */
  let playability: PlayabilityStatus | null = null;
  let hooked = false;
  let lastEventAt: number | null = null;

  const findTrack = (videoId: string): Track | undefined =>
    recentTracks.get(videoId)?.track ??
    queue.find((item) => item.videoId === videoId);

  /** Records or clears the app-level status; emits only when it changed. */
  const applyPlayability = (
    next: PlayabilityStatus | null,
    effects: ResolverEffect[]
  ): void => {
    if (playabilityEquals(next, playability)) {
      return;
    }
    playability = next;
    effects.push({ type: "playability", playability: next });
  };

  const switchTo = (
    track: Track,
    reason: TrackChangeReason,
    effects: ResolverEffect[]
  ): void => {
    if (track.videoId === currentVideoId) {
      return;
    }
    currentVideoId = track.videoId;
    // Lyrics belong to a track: the integration core clears them on switch, so
    // the resolver forgets them too and a later payload re-emits.
    lyrics = null;
    effects.push({ type: "track", track, reason });
    // Playability is a property of the track that just became current: promote
    // its own recorded status (or clear the previous track's).
    applyPlayability(
      recentTracks.get(track.videoId)?.playability ?? null,
      effects
    );
  };

  const applyLyrics = (next: Lyrics, effects: ResolverEffect[]): void => {
    const signature = JSON.stringify(next);
    if (signature === JSON.stringify(lyrics)) {
      return;
    }
    lyrics = next;
    effects.push({ type: "lyrics", lyrics: next });
  };

  /**
   * Static lyrics never replace timed ones; the reverse upgrade is the point of
   * routing the transcript at all.
   */
  const staticWouldDowngrade = (next: Lyrics): boolean =>
    next?.kind === "static" && lyrics?.kind === "timed";

  const applyDurationMatch = (
    duration: number,
    effects: ResolverEffect[]
  ): void => {
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }
    const candidates = recentTracks.matchDuration(duration, toleranceSeconds);
    if (candidates.length === 0) {
      // Nothing observed yet: stay pending (a heartbeat or anchor may still land).
      return;
    }
    const isCurrent = candidates.some(
      (fact) => fact.track.videoId === currentVideoId
    );
    if (isCurrent) {
      awaitingDurationMatch = false;
      // Repeat-restart: same track restarted, no switch.
      return;
    }
    if (candidates.length > 1) {
      // Ambiguous match between prefetched neighbours: stay pending for the
      // heartbeat instead of guessing the most recently recorded fact.
      return;
    }
    awaitingDurationMatch = false;
    const chosen = candidates.at(-1);
    if (chosen) {
      switchTo(chosen.track, "duration-match", effects);
    }
  };

  const handleVideoEvent = (event: VideoEvent): ResolverEffect[] => {
    const effects: ResolverEffect[] = [];
    hooked = true;
    lastEventAt = event.at;
    if (startsFromTop(event)) {
      awaitingDurationMatch = true;
    }
    if (awaitingDurationMatch && typeof event.duration === "number") {
      applyDurationMatch(event.duration, effects);
    }
    effects.push({ type: "hook-health", hooked, lastEventAt });
    const playback = toPlaybackPatch(event);
    if (Object.keys(playback).length > 0) {
      effects.push({ type: "playback", playback });
    }
    return effects;
  };

  const handleRequest = (event: NetworkRequestEvent): ResolverEffect[] => {
    if (event.endpoint === "get_transcript") {
      rememberRequestOwner(transcriptOwners, event.requestId, currentVideoId);
      return [];
    }
    if (event.endpoint === "get_lyrics" || event.endpoint === "browse") {
      rememberRequestOwner(lyricsOwners, event.requestId, currentVideoId);
      return [];
    }
    if (event.endpoint !== "heartbeat") {
      return [];
    }
    const videoId = heartbeatVideoId(event.requestJson);
    if (videoId === null || videoId === "") {
      return [];
    }
    const track = findTrack(videoId);
    if (!track) {
      return [];
    }
    awaitingDurationMatch = false;
    const effects: ResolverEffect[] = [];
    switchTo(track, "heartbeat", effects);
    return effects;
  };

  const applyQueue = (
    items: readonly Track[],
    isContinuation: boolean,
    effects: ResolverEffect[]
  ): void => {
    const next = (isContinuation ? mergeQueue(queue, items) : [...items]).slice(
      0,
      MAX_QUEUE_ITEMS
    );
    const signature = next.map((item) => item.videoId).join("|");
    if (signature === queueSignature) {
      return;
    }
    queue = next;
    queueSignature = signature;
    effects.push({ type: "queue", queue: next });
  };

  const handlePlayerResponse = (responseJson: JsonValue): ResolverEffect[] => {
    const info = parsePlayer(responseJson);
    if (!info) {
      return [];
    }
    // A player response is a FACT about one video, never "now playing": both the
    // track and its status are recorded together, keyed by video id.
    recentTracks.record({
      playability: info.playabilityStatus,
      track: info.track,
    });
    // A prefetch for another queue entry is stored silently; only a response for
    // the track actually playing may describe the current state.
    if (info.videoId !== currentVideoId) {
      return [];
    }
    const effects: ResolverEffect[] = [];
    applyPlayability(info.playabilityStatus, effects);
    return effects;
  };

  /**
   * The watch page embeds its first `/player` answer as
   * `ytInitialPlayerResponse` instead of fetching it over the network, so a
   * direct page load has no `/player` traffic for the interceptor to learn the
   * track from. The host reads that embedded response once the document is
   * loaded and, because a watch URL names the video, passes the expected id so
   * a stale read cannot switch the store to the wrong track.
   */
  const handleInitialPlayerResponse = (
    responseJson: JsonValue,
    expectedVideoId?: string
  ): ResolverEffect[] => {
    const info = parsePlayer(responseJson);
    if (!info) {
      return [];
    }
    if (expectedVideoId !== undefined && info.videoId !== expectedVideoId) {
      return [];
    }
    recentTracks.record({
      playability: info.playabilityStatus,
      track: info.track,
    });
    awaitingDurationMatch = false;
    const effects: ResolverEffect[] = [];
    switchTo(info.track, "initial", effects);
    return effects;
  };

  const handleNextResponse = (
    event: NetworkResponseEvent
  ): ResolverEffect[] => {
    const parsed = parseNext(event.responseJson ?? null, event.url);
    // Real traffic sends plenty of non-continuation `/next` responses with an
    // empty queue (browsing a playlist detail, a new surface): they are noise,
    // not a queue. Treating them as a replacement wipes a populated queue and
    // drops the anchor, so they are ignored entirely.
    if (!parsed.isContinuation && parsed.queueItems.length === 0) {
      return [];
    }
    const effects: ResolverEffect[] = [];
    applyQueue(parsed.queueItems, parsed.isContinuation, effects);
    const anchor = parsed.queueItems.at(0);
    if (!parsed.isContinuation && anchor && currentVideoId === null) {
      switchTo(anchor, "queue-anchor", effects);
    }
    return effects;
  };

  /**
   * `browse` and `get_lyrics` both can answer with the lyrics surface. Their
   * payload carries no video identity, so it is attributed to the track the
   * request was issued for: a panel that finishes loading after a skip is
   * dropped instead of showing the previous track's lyrics under the new one.
   *
   * Only a real lyrics answer may change what is showing:
   * - `responseJson === undefined` means the body was refused or unreadable,
   *   not that the track has no lyrics: it is no verdict and changes nothing.
   * - `get_lyrics` is the dedicated lyrics endpoint, so it may set or clear
   *   wholesale.
   * - `browse` carries every surface (albums, playlists, search, queue
   *   reloads). It may set lyrics only when it contains the actual lyrics
   *   renderer; without one it is incidental browsing traffic that must
   *   neither clear the current lyrics nor turn a description shelf into
   *   static lyrics.
   */
  const handleLyricsResponse = (
    event: NetworkResponseEvent
  ): ResolverEffect[] => {
    const owner = takeRequestOwner(lyricsOwners, event.requestId);
    if (owner !== undefined && owner !== currentVideoId) {
      return [];
    }
    if (event.responseJson === undefined) {
      return [];
    }
    const fromBrowse = event.endpoint === "browse";
    if (fromBrowse && !hasLyricsRenderer(event.responseJson)) {
      return [];
    }
    const next = toStoreLyrics(parseBrowseLyrics(event.responseJson));
    if (fromBrowse && next === null) {
      return [];
    }
    if (staticWouldDowngrade(next)) {
      return [];
    }
    const effects: ResolverEffect[] = [];
    applyLyrics(next, effects);
    return effects;
  };

  /**
   * Transcript responses are TIMED lyrics. They are attributed to the track the
   * request was issued for, so a panel that finishes loading after a skip is
   * dropped instead of captioning the next track with the previous one's lines.
   */
  const handleTranscriptResponse = (
    event: NetworkResponseEvent
  ): ResolverEffect[] => {
    const owner = takeRequestOwner(transcriptOwners, event.requestId);
    if (currentVideoId === null) {
      return [];
    }
    if (owner !== undefined && owner !== currentVideoId) {
      return [];
    }
    const next = toStoreLyrics(parseTranscript(event.responseJson ?? null));
    if (next === null) {
      return [];
    }
    const effects: ResolverEffect[] = [];
    applyLyrics(next, effects);
    return effects;
  };

  const handleResponse = (event: NetworkResponseEvent): ResolverEffect[] => {
    const responseJson = event.responseJson ?? null;
    switch (event.endpoint) {
      case "player": {
        return handlePlayerResponse(responseJson);
      }
      case "next": {
        return handleNextResponse(event);
      }
      case "browse":
      case "get_lyrics": {
        return handleLyricsResponse(event);
      }
      case "get_transcript": {
        return handleTranscriptResponse(event);
      }
      case "heartbeat":
      case "other": {
        return [];
      }
      default: {
        // A new endpoint must be handled here, not silently ignored.
        const unhandled: never = event.endpoint;
        return unhandled;
      }
    }
  };

  const getCurrentVideoId = (): string | null => currentVideoId;
  const getRecentTracks = (): RecentTracks => recentTracks;
  const getQueue = (): readonly Track[] => queue;

  return {
    handleInitialPlayerResponse,
    handleVideoEvent,
    handleRequest,
    handleResponse,
    getCurrentVideoId,
    getQueue,
    getRecentTracks,
  };
};
