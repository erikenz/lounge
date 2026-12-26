import { describe, expect, it } from "vitest";

import type { PlayabilityStatus, Track } from "../types";
import { RECENT_TRACKS_CAPACITY, createRecentTracks } from "./recent-tracks";
import type { RecentTrackFact } from "./recent-tracks";

const track = (videoId: string, lengthSeconds: number): Track => ({
  videoId,
  title: `Title ${videoId}`,
  author: "Author",
  lengthSeconds,
  thumbnails: [],
});

const fact = (
  videoId: string,
  lengthSeconds: number,
  playability: PlayabilityStatus | null = null
): RecentTrackFact => ({
  playability,
  track: track(videoId, lengthSeconds),
});

describe("recent tracks facts store", () => {
  it("records and reads facts by videoId", () => {
    const facts = createRecentTracks();
    facts.record(fact("a", 200));

    expect(facts.get("a")?.track.lengthSeconds).toBe(200);
    expect(facts.get("missing")).toBeUndefined();
  });

  it("caps the map and evicts the oldest observation", () => {
    const facts = createRecentTracks();
    for (let index = 0; index < RECENT_TRACKS_CAPACITY + 3; index += 1) {
      facts.record(fact(`v${index}`, index + 1));
    }

    expect(facts.size()).toBe(RECENT_TRACKS_CAPACITY);
    expect(facts.get("v0")).toBeUndefined();
    expect(facts.get("v2")).toBeUndefined();
    expect(facts.get("v3")).toBeDefined();
    expect(facts.all().at(-1)?.track.videoId).toBe(
      `v${RECENT_TRACKS_CAPACITY + 2}`
    );
  });

  it("refreshes a re-observed fact to the newest position", () => {
    const facts = createRecentTracks();
    facts.record(fact("a", 200));
    facts.record(fact("b", 300));
    facts.record(fact("a", 201));

    expect(facts.size()).toBe(2);
    expect(facts.all().map((item) => item.track.videoId)).toStrictEqual([
      "b",
      "a",
    ]);
    expect(facts.get("a")?.track.lengthSeconds).toBe(201);
  });

  it("keeps playability beside the track it arrived for", () => {
    const facts = createRecentTracks();
    facts.record(fact("a", 200, { status: "OK", reason: null }));
    facts.record(fact("b", 300, { status: "UNPLAYABLE", reason: "nope" }));

    expect(facts.get("a")?.playability).toStrictEqual({
      status: "OK",
      reason: null,
    });
    expect(facts.get("b")?.playability).toStrictEqual({
      status: "UNPLAYABLE",
      reason: "nope",
    });

    // A later fact for the same video replaces both halves together.
    facts.record(fact("a", 201));

    expect(facts.get("a")?.playability).toBeNull();
  });

  it("matches durations within the one second tolerance", () => {
    const facts = createRecentTracks();
    facts.record(fact("a", 213));
    facts.record(fact("b", 185));

    expect(
      facts.matchDuration(213).map((item) => item.track.videoId)
    ).toStrictEqual(["a"]);
    expect(
      facts.matchDuration(212.4).map((item) => item.track.videoId)
    ).toStrictEqual(["a"]);
    expect(facts.matchDuration(214.01)).toStrictEqual([]);
    expect(
      facts.matchDuration(213, 0.5).map((item) => item.track.videoId)
    ).toStrictEqual(["a"]);
  });

  it("never matches on non-finite or non-positive durations", () => {
    const facts = createRecentTracks();
    facts.record(fact("a", 0));
    facts.record(fact("b", 100));

    expect(facts.matchDuration(Number.NaN)).toStrictEqual([]);
    expect(facts.matchDuration(Number.POSITIVE_INFINITY)).toStrictEqual([]);
    expect(facts.matchDuration(0)).toStrictEqual([]);
    expect(facts.matchDuration(-100)).toStrictEqual([]);
  });
});
