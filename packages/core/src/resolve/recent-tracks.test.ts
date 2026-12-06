import { describe, expect, it } from "vitest";

import type { Track } from "../types";
import { RECENT_TRACKS_CAPACITY, createRecentTracks } from "./recent-tracks";

const track = (videoId: string, lengthSeconds: number): Track => ({
  videoId,
  title: `Title ${videoId}`,
  author: "Author",
  lengthSeconds,
  thumbnails: [],
});

describe("recent tracks facts store", () => {
  it("records and reads facts by videoId", () => {
    const facts = createRecentTracks();
    facts.record(track("a", 200));

    expect(facts.get("a")?.lengthSeconds).toBe(200);
    expect(facts.get("missing")).toBeUndefined();
  });

  it("caps the map and evicts the oldest observation", () => {
    const facts = createRecentTracks();
    for (let index = 0; index < RECENT_TRACKS_CAPACITY + 3; index += 1) {
      facts.record(track(`v${index}`, index + 1));
    }

    expect(facts.size()).toBe(RECENT_TRACKS_CAPACITY);
    expect(facts.get("v0")).toBeUndefined();
    expect(facts.get("v2")).toBeUndefined();
    expect(facts.get("v3")).toBeDefined();
    expect(facts.all().at(-1)?.videoId).toBe(`v${RECENT_TRACKS_CAPACITY + 2}`);
  });

  it("refreshes a re-observed fact to the newest position", () => {
    const facts = createRecentTracks();
    facts.record(track("a", 200));
    facts.record(track("b", 300));
    facts.record(track("a", 201));

    expect(facts.size()).toBe(2);
    expect(facts.all().map((item) => item.videoId)).toEqual(["b", "a"]);
    expect(facts.get("a")?.lengthSeconds).toBe(201);
  });

  it("matches durations within the one second tolerance", () => {
    const facts = createRecentTracks();
    facts.record(track("a", 213));
    facts.record(track("b", 185));

    expect(facts.matchDuration(213).map((item) => item.videoId)).toEqual(["a"]);
    expect(facts.matchDuration(212.4).map((item) => item.videoId)).toEqual([
      "a",
    ]);
    expect(facts.matchDuration(214.01)).toEqual([]);
    expect(facts.matchDuration(213, 0.5).map((item) => item.videoId)).toEqual([
      "a",
    ]);
  });

  it("never matches on non-finite or non-positive durations", () => {
    const facts = createRecentTracks();
    facts.record(track("a", 0));
    facts.record(track("b", 100));

    expect(facts.matchDuration(Number.NaN)).toEqual([]);
    expect(facts.matchDuration(Number.POSITIVE_INFINITY)).toEqual([]);
    expect(facts.matchDuration(0)).toEqual([]);
    expect(facts.matchDuration(-100)).toEqual([]);
  });
});
