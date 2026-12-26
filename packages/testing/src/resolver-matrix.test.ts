import { createNowPlayingResolver } from "@lounge/core";
import type {
  LoungeState,
  NetworkEndpoint,
  ResolverEffect,
} from "@lounge/core";
import { afterEach, describe, expect, it } from "vitest";

import { loadFixture, loadFixtureJson } from "./fixtures";
import type { Harness } from "./support/harness";
import { createHarness } from "./support/harness";
import { networkRequest, networkResponse } from "./support/network-events";
import {
  BROWSE_URL,
  GET_LYRICS_URL,
  GET_TRANSCRIPT_URL,
  HEARTBEAT_URL,
  NEXT_CONTINUATION_URL,
  NEXT_URL,
  PLAYER_URL,
} from "./support/urls";

/**
 * The §4.7 binding test matrix.
 *
 * Every scenario drives the REAL resolver, parsers and interceptor through
 * `createIntegrationCore` — network responses arrive through the fake CDP
 * transport, video events through the renderer seam — and asserts the resulting
 * store snapshot. Fixtures are real files from `fixtures/`, so a scenario cannot
 * pass against a hand-inlined payload the parser was never asked to survive.
 */

const openHarnesses: Harness[] = [];

const open = (): Harness => {
  const harness = createHarness();
  openHarnesses.push(harness);
  return harness;
};

/** The `track` effects in one batch, narrowed to the switch they record. */
const isTrackEffect = (
  effect: ResolverEffect
): effect is Extract<ResolverEffect, { type: "track" }> =>
  effect.type === "track";

const CANONICAL_ID = "dQw4w9WgXcQ";
const SECOND_ID = "kXYiU_JCYtU";
const THIRD_ID = "kJQP7kiw5Fk";

/** Canonical player facts + the initial queue, anchored on its first item. */
const startSession = (harness: Harness): void => {
  harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));
  harness.deliver(NEXT_URL, loadFixtureJson("next/initial-queue"));
};

describe("resolver matrix", () => {
  afterEach(() => {
    for (const harness of openHarnesses.splice(0)) {
      harness.stop();
    }
  });

  describe("queue anchor (weakest authority)", () => {
    it("anchors the first queue item of the initial /next response", () => {
      const harness = open();
      startSession(harness);

      const state = harness.state();

      expect(state.track?.videoId).toBe(CANONICAL_ID);
      expect(state.track?.title).toBe("Sample Song 1");
      expect(state.track?.lengthSeconds).toBe(213);
      // The wrapper's counterpart renderer is offered in a row menu, not queued.
      expect(state.queue.map((item) => item.videoId)).toStrictEqual([
        CANONICAL_ID,
        SECOND_ID,
        THIRD_ID,
      ]);
      expect(state.playability).toStrictEqual({ reason: null, status: "OK" });
      // Nothing is playing yet: an anchor is not playback state.
      expect(state.playback.paused).toBe(true);
      expect(state.videoHookHealth).toStrictEqual({
        hooked: false,
        lastEventAt: null,
      });
    });

    it("never re-anchors once a track is known", () => {
      const harness = open();
      startSession(harness);
      const anchored = harness.state().track;

      harness.deliver(NEXT_URL, loadFixtureJson("next/refresh-queue"));

      const state = harness.state();

      expect(state.track).toBe(anchored);
      expect(state.queue.map((item) => item.videoId)).toStrictEqual([
        "y6120QOlsfU",
        "9bZkp7q19f0",
      ]);
    });

    it("reads a deeply nested non-continuation queue", () => {
      const harness = open();
      harness.deliver(NEXT_URL, loadFixtureJson("next/deep-nested"));

      const state = harness.state();

      expect(state.track?.videoId).toBe("5NV6Rdv1a3I");
      expect(state.queue.map((item) => item.videoId)).toStrictEqual([
        "5NV6Rdv1a3I",
        "7wtfhZwyrcc",
      ]);
      expect(state.queue.map((item) => item.lengthSeconds)).toStrictEqual([
        248, 204,
      ]);
    });
  });

  describe("player responses are facts, never now playing", () => {
    it("does not let a prefetched response become now playing", () => {
      const harness = open();
      startSession(harness);

      harness.deliver(PLAYER_URL, loadFixtureJson("player/prefetch-mismatch"));

      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);
      expect(harness.state().playback.paused).toBe(true);
    });

    it("ignores a prefetch whose advertised length no playback matches", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(PLAYER_URL, loadFixtureJson("player/prefetch-mismatch"));

      // Still the canonical track: 213 matches its fact.
      harness.emitVideo({
        at: 1000,
        currentTime: 0,
        duration: 213,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);

      // The prefetch advertises 999s, the actual playback is 281s.
      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 281,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);

      // A duration match is still the switch signal: the fact stays usable.
      harness.emitVideo({ at: 3000, duration: 999, type: "loadedmetadata" });

      expect(harness.state().track?.videoId).toBe(THIRD_ID);
    });

    it("resolves a duration match deferred until the player response arrives", () => {
      const harness = open();

      // Playback starts before any fact is known.
      harness.emitVideo({
        at: 1000,
        currentTime: 0,
        freshStart: true,
        type: "play",
      });
      harness.emitVideo({ at: 1100, currentTime: 0.2, type: "timeupdate" });

      expect(harness.state().track).toBeNull();

      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));

      expect(harness.state().track).toBeNull();

      harness.emitVideo({
        at: 1200,
        currentTime: 0.4,
        duration: 213,
        type: "timeupdate",
      });

      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);
    });
  });

  describe("skip detection (fresh start + duration match)", () => {
    it("switches forward in a single event cycle", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));

      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });

      const state = harness.state();

      expect(state.track?.videoId).toBe(SECOND_ID);
      expect(state.track?.title).toBe("Sample Song 2");
    });

    it("does not switch when a fresh start matches the current track (skip back)", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));
      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });
      const current = harness.state().track;

      // Skipping back: the element reports the previous track's duration.
      harness.emitVideo({
        at: 3000,
        currentTime: 0,
        duration: 213,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);

      // ...and the same track reported again resolves to the current fact.
      harness.emitVideo({
        at: 4000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(SECOND_ID);
      expect(current).toBeDefined();
    });

    it("treats a repeat restart of the same track as no switch", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));
      harness.emitVideo({
        at: 2000,
        currentTime: 180,
        duration: 185,
        freshStart: true,
        type: "play",
      });
      const current = harness.state().track;

      harness.emitVideo({
        at: 3000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(SECOND_ID);
      expect(harness.state().playback.currentTime).toBe(0);
      expect(harness.state().lyrics).toBeNull();
      expect(current?.videoId).toBe(SECOND_ID);
    });

    it("ignores a refreshed player response for the track already playing", () => {
      const harness = open();
      startSession(harness);
      harness.emitVideo({
        at: 2000,
        currentTime: 10,
        duration: 213,
        type: "timeupdate",
      });
      const current = harness.state().track;

      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));

      expect(harness.state().track).toBe(current);
    });
  });

  describe("heartbeat correction (strongest authority)", () => {
    it("overrides a duration-matched track", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));
      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(SECOND_ID);

      // ~3s after the skip the player reports what is actually playing.
      harness.request(HEARTBEAT_URL, loadFixtureJson("heartbeat/playing"));

      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);
    });

    it("verifies the current track without switching", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));
      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });
      const current = harness.state().track;

      const nextBeat = loadFixture("heartbeat/playing");
      harness.request(HEARTBEAT_URL, {
        sequenceNumber: nextBeat.sequenceNumber + 1,
        videoId: SECOND_ID,
      });

      expect(harness.state().track).toBe(current);
    });

    it("switches to a track known only from the queue", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(
        NEXT_CONTINUATION_URL,
        loadFixtureJson("next/continuation-append")
      );

      expect(harness.state().queue.map((item) => item.videoId)).toContain(
        "fJ9rUzIMcZQ"
      );

      harness.request(HEARTBEAT_URL, loadFixtureJson("heartbeat/queue-only"));

      const state = harness.state();

      expect(state.track?.videoId).toBe("fJ9rUzIMcZQ");
      expect(state.track?.title).toBe("Sample Song 4");
    });

    it("ignores a heartbeat for a video known to neither facts nor queue", () => {
      const harness = open();
      startSession(harness);
      const current = harness.state().track;

      harness.request(HEARTBEAT_URL, {
        sequenceNumber: 1,
        videoId: "neverObserved",
      });

      expect(harness.state().track).toBe(current);
    });

    it("does not count a youtubei body whose videoId is nested", () => {
      const harness = open();
      startSession(harness);
      const current = harness.state().track;

      harness.request(
        HEARTBEAT_URL,
        loadFixtureJson("heartbeat/nested-video-id")
      );

      expect(harness.state().track).toBe(current);
    });
  });

  describe("playability attribution", () => {
    it("never promotes a prefetch for the next track", () => {
      const harness = open();
      startSession(harness);

      expect(harness.state().playability).toStrictEqual({
        reason: null,
        status: "OK",
      });

      // `framework-updates` describes the SECOND queue entry and is UNPLAYABLE:
      // it must not be read as the current track's status.
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));

      expect(harness.state().playability).toStrictEqual({
        reason: null,
        status: "OK",
      });
      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);
    });

    it("promotes that fact once the track it describes is current", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));

      // A heartbeat is the authoritative switch; the stored status now describes
      // the track that is actually playing.
      harness.request(HEARTBEAT_URL, { sequenceNumber: 1, videoId: SECOND_ID });

      expect(harness.state().track?.videoId).toBe(SECOND_ID);
      expect(harness.state().playability).toStrictEqual({
        reason: "This video is not available in your country",
        status: "UNPLAYABLE",
      });
    });

    it("reports a later real response for the current track", () => {
      const harness = open();
      // Anchored with no player facts: nothing is known about playability yet.
      harness.deliver(NEXT_URL, loadFixtureJson("next/initial-queue"));

      expect(harness.state().playability).toBeNull();

      // A prefetch for the next track changes nothing...
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));

      expect(harness.state().playability).toBeNull();

      // ...and the response for the track that is playing does.
      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));

      expect(harness.state().playability).toStrictEqual({
        reason: null,
        status: "OK",
      });
    });

    it("never takes playability from a next response", () => {
      const harness = open();
      startSession(harness);

      harness.deliver(NEXT_URL, loadFixtureJson("next/restricted-item"));

      // The ad-ified videoDetails inside `next` is not a fact about the track.
      expect(harness.state().playability).toStrictEqual({
        reason: null,
        status: "OK",
      });
      expect(harness.state().queue.map((item) => item.videoId)).toStrictEqual([
        CANONICAL_ID,
        CANONICAL_ID,
      ]);
    });
  });

  describe("queue updates", () => {
    it("appends continuation items and drops duplicates", () => {
      const harness = open();
      startSession(harness);

      harness.deliver(
        NEXT_CONTINUATION_URL,
        loadFixtureJson("next/continuation-append")
      );

      const ids = harness.state().queue.map((item) => item.videoId);

      expect(ids).toStrictEqual([
        CANONICAL_ID,
        SECOND_ID,
        THIRD_ID,
        "fJ9rUzIMcZQ",
      ]);
      expect(ids).not.toContain("counterpartLive");
      // Appending a continuation never moves now-playing.
      expect(harness.state().track?.videoId).toBe(CANONICAL_ID);
    });

    it("replaces the queue on a non-continuation response", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(
        NEXT_CONTINUATION_URL,
        loadFixtureJson("next/continuation-append")
      );

      expect(harness.state().queue).toHaveLength(4);

      harness.deliver(NEXT_URL, loadFixtureJson("next/refresh-queue"));

      expect(harness.state().queue.map((item) => item.videoId)).toStrictEqual([
        "y6120QOlsfU",
        "9bZkp7q19f0",
      ]);
    });
  });

  describe("lyrics", () => {
    it("extracts timed lyrics, deduplicated and sorted by start time", () => {
      const harness = open();
      startSession(harness);

      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-timed"));

      expect(harness.state().lyrics).toStrictEqual({
        kind: "timed",
        lines: [
          { startTimeMs: 0, text: "First line arrives last" },
          { startTimeMs: 4200, text: "Second line, offset form" },
          { startTimeMs: 9000, text: "Third line arrives first" },
        ],
      });
    });

    it("stores static lyrics from get_lyrics as one block", () => {
      const harness = open();
      startSession(harness);

      harness.deliver(
        GET_LYRICS_URL,
        loadFixtureJson("browse/lyrics-static-shelf")
      );

      expect(harness.state().lyrics).toStrictEqual({
        kind: "static",
        text: "Static line one\nStatic line two",
      });
    });

    it("never turns a browse description shelf into static lyrics", () => {
      const harness = open();
      startSession(harness);

      harness.deliver(
        BROWSE_URL,
        loadFixtureJson("browse/lyrics-static-shelf")
      );

      expect(harness.state().lyrics).toBeNull();
    });

    it("clears available lyrics when get_lyrics carries none", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-timed"));

      expect(harness.state().lyrics).not.toBeNull();

      harness.deliver(GET_LYRICS_URL, loadFixtureJson("browse/lyrics-none"));

      expect(harness.state().lyrics).toBeNull();
    });

    it("keeps lyrics when a browse response has no lyrics renderer", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-timed"));
      const timed = harness.state().lyrics;

      expect(timed).not.toBeNull();

      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-none"));

      expect(harness.state().lyrics).toBe(timed);
    });

    it("upgrades a static shelf from get_lyrics to timed lyrics when the transcript arrives", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(
        GET_LYRICS_URL,
        loadFixtureJson("browse/lyrics-static-shelf")
      );

      expect(harness.state().lyrics?.kind).toBe("static");

      harness.deliver(
        GET_TRANSCRIPT_URL,
        loadFixtureJson("browse/transcript-timed")
      );

      expect(harness.state().lyrics).toStrictEqual({
        kind: "timed",
        lines: [
          { startTimeMs: 0, text: "First line arrives last" },
          { startTimeMs: 4200, text: "Second line, plain text" },
          { startTimeMs: 9000, text: "Third line arrives first" },
        ],
      });
    });

    it("never downgrades transcript lyrics to a later static shelf", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(
        GET_TRANSCRIPT_URL,
        loadFixtureJson("browse/transcript-timed")
      );
      const timed = harness.state().lyrics;

      harness.deliver(
        GET_LYRICS_URL,
        loadFixtureJson("browse/lyrics-static-shelf")
      );

      expect(harness.state().lyrics).toBe(timed);
    });

    it("drops cues with junk offsets from a transcript", () => {
      const harness = open();
      startSession(harness);

      harness.deliver(
        GET_TRANSCRIPT_URL,
        loadFixtureJson("browse/transcript-junk-timestamps")
      );

      expect(harness.state().lyrics).toStrictEqual({
        kind: "timed",
        lines: [{ startTimeMs: 8200, text: "Only surviving line" }],
      });
    });

    it("clears lyrics when the track changes", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-timed"));
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));

      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(SECOND_ID);
      expect(harness.state().lyrics).toBeNull();
    });

    it("clears timed transcript lyrics when the track changes", () => {
      const harness = open();
      startSession(harness);
      harness.deliver(
        GET_TRANSCRIPT_URL,
        loadFixtureJson("browse/transcript-timed")
      );
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));

      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(SECOND_ID);
      expect(harness.state().lyrics).toBeNull();
    });

    it("ignores a transcript whose request belonged to the previous track", () => {
      const harness = open();
      startSession(harness);
      // The panel is opened for the canonical track, then the user skips.
      harness.request(GET_TRANSCRIPT_URL, undefined, {
        requestId: "transcript-1",
      });
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));
      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });

      expect(harness.state().track?.videoId).toBe(SECOND_ID);

      // The panel finally loads, for the track that is no longer playing.
      harness.finish(
        "transcript-1",
        loadFixtureJson("browse/transcript-timed")
      );

      expect(harness.state().lyrics).toBeNull();
    });
  });

  describe("state propagation", () => {
    it("propagates hook health on every video event", () => {
      const harness = open();

      expect(harness.state().videoHookHealth).toStrictEqual({
        hooked: false,
        lastEventAt: null,
      });

      harness.emitVideo({ at: 5000, currentTime: 0, type: "loadedmetadata" });

      expect(harness.state().videoHookHealth).toStrictEqual({
        hooked: true,
        lastEventAt: 5000,
      });

      harness.emitVideo({ at: 6000, currentTime: 20, type: "timeupdate" });

      expect(harness.state().videoHookHealth).toStrictEqual({
        hooked: true,
        lastEventAt: 6000,
      });
    });

    it("records the authority that caused each switch", () => {
      const resolver = createNowPlayingResolver();
      const playlist: NetworkEndpoint = "next";
      const player: NetworkEndpoint = "player";
      const heartbeat: NetworkEndpoint = "heartbeat";

      const anchored = resolver.handleResponse(
        networkResponse(
          playlist,
          NEXT_URL,
          loadFixtureJson("next/initial-queue")
        )
      );
      const anchoredTracks = anchored.filter(isTrackEffect);

      expect(anchoredTracks).toHaveLength(1);
      expect(anchoredTracks[0]?.reason).toBe("queue-anchor");
      expect(anchoredTracks[0]?.track.videoId).toBe(CANONICAL_ID);

      resolver.handleResponse(
        networkResponse(
          player,
          PLAYER_URL,
          loadFixtureJson("player/framework-updates")
        )
      );
      const sawSkip = (effects: ReturnType<typeof resolver.handleVideoEvent>) =>
        effects.filter((effect) => effect.type === "track");

      const skipped = sawSkip(
        resolver.handleVideoEvent({
          at: 2000,
          currentTime: 0,
          duration: 185,
          freshStart: true,
          type: "play",
        })
      );

      expect(skipped).toStrictEqual([
        expect.objectContaining({ reason: "duration-match", type: "track" }),
      ]);

      const corrected = resolver.handleRequest(
        networkRequest(
          heartbeat,
          HEARTBEAT_URL,
          loadFixtureJson("heartbeat/playing")
        )
      );
      const correctedTracks = corrected.filter(isTrackEffect);

      expect(correctedTracks).toHaveLength(1);
      expect(correctedTracks[0]?.reason).toBe("heartbeat");
      expect(correctedTracks[0]?.track.videoId).toBe(CANONICAL_ID);
      expect(resolver.getCurrentVideoId()).toBe(CANONICAL_ID);
    });

    it("stops writing state after stop() and ignores late events", () => {
      const harness = open();
      startSession(harness);
      harness.stop();

      const before: LoungeState = harness.state();
      harness.emitVideo({
        at: 1000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));

      expect(harness.state()).toBe(before);
    });
  });
});
