import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createNowPlayingResolver,
  parseBrowseLyrics,
  parseNext,
  parsePlayer,
} from "@lounge/core";
import type { JsonValue } from "@lounge/core";
import { describe, expect, it } from "vitest";

import { networkRequest, networkResponse } from "./support/network-events";

/**
 * Replay of REAL, redacted YouTube Music traffic.
 *
 * `fixtures/recorded/` holds a session captured in filename order
 * (`<timestamp>-<endpoint>-<n>.json`), so replaying it in that order reproduces
 * the sequence the resolver actually saw in the wild — including the empty
 * `/next` responses browsing produces between real queue payloads.
 */

type RecordedEndpoint = "browse" | "heartbeat" | "next" | "player";

interface RecordedFixture {
  readonly endpoint: RecordedEndpoint;
  readonly file: string;
  readonly requestJson?: JsonValue;
  readonly responseJson?: JsonValue;
  readonly url: string;
}

const RECORDED_DIRECTORY = fileURLToPath(
  new URL("../fixtures/recorded/", import.meta.url)
);

const ENDPOINT_PATTERN =
  /-(?<endpoint>browse|heartbeat|next|player)-\d+\.json$/u;

const endpointFromFileName = (file: string): RecordedEndpoint => {
  const endpoint = ENDPOINT_PATTERN.exec(file)?.groups?.endpoint;
  if (
    endpoint !== "browse" &&
    endpoint !== "heartbeat" &&
    endpoint !== "next" &&
    endpoint !== "player"
  ) {
    throw new Error(`Unrecognised recorded fixture name: ${file}`);
  }
  return endpoint;
};

const loadRecorded = (): readonly RecordedFixture[] =>
  readdirSync(RECORDED_DIRECTORY)
    .filter((file) => file.endsWith(".json"))
    .toSorted()
    .map((file) => {
      // SAFETY: recorded fixtures are plain JSON written by the recorder.
      const raw = JSON.parse(
        readFileSync(path.join(RECORDED_DIRECTORY, file), "utf-8")
      ) as Omit<RecordedFixture, "endpoint" | "file">;
      return { ...raw, endpoint: endpointFromFileName(file), file };
    });

const recorded = loadRecorded();

const nonEmptyNext = recorded.filter((fixture) => {
  if (fixture.endpoint !== "next") {
    return false;
  }
  return (
    parseNext(fixture.responseJson ?? null, fixture.url).queueItems.length > 0
  );
});

/** Replays the whole recording and returns the resolver plus what was seen. */
const replaySession = () => {
  const resolver = createNowPlayingResolver();
  const emptyNextEffects: { file: string; effects: number }[] = [];
  let clock = 0;
  let lastPlayedVideoId: string | null = null;

  for (const fixture of recorded) {
    clock += 1;
    if (fixture.endpoint === "heartbeat") {
      resolver.handleRequest(
        networkRequest("heartbeat", fixture.url, fixture.requestJson)
      );
      continue;
    }
    if (fixture.endpoint === "browse") {
      resolver.handleResponse(
        networkResponse("browse", fixture.url, fixture.responseJson)
      );
      continue;
    }
    if (fixture.endpoint === "next") {
      const effects = resolver.handleResponse(
        networkResponse("next", fixture.url, fixture.responseJson)
      );
      const parsed = parseNext(fixture.responseJson ?? null, fixture.url);
      if (!parsed.isContinuation && parsed.queueItems.length === 0) {
        emptyNextEffects.push({ file: fixture.file, effects: effects.length });
      }
      continue;
    }
    // player: the fact is recorded, then the renderer reports audio starting.
    resolver.handleResponse(
      networkResponse("player", fixture.url, fixture.responseJson)
    );
    const info = parsePlayer(fixture.responseJson ?? null);
    if (!info) {
      continue;
    }
    lastPlayedVideoId = info.videoId;
    resolver.handleVideoEvent({
      type: "play",
      at: clock,
      currentTime: 0,
      paused: false,
      freshStart: true,
    });
    resolver.handleVideoEvent({
      type: "timeupdate",
      at: clock + 1,
      currentTime: 1,
      duration: info.lengthSeconds,
      paused: false,
    });
  }

  return { emptyNextEffects, lastPlayedVideoId, resolver };
};

describe("recorded real-traffic replay", () => {
  it("loads the recorded session in filename order", () => {
    expect(recorded.length).toBeGreaterThan(20);
    expect(recorded.map((fixture) => fixture.file)).toEqual(
      recorded.map((fixture) => fixture.file).toSorted()
    );
    expect(recorded.some((fixture) => fixture.endpoint === "player")).toBe(
      true
    );
    expect(nonEmptyNext.length).toBeGreaterThan(0);
    // The recording contains the empty non-continuation responses that used to
    // wipe the queue; they are only meaningful when they are actually present.
    expect(
      recorded.filter((fixture) => fixture.endpoint === "next").length
    ).toBeGreaterThan(nonEmptyNext.length);
  });

  it("keeps the populated queue and the last played track", () => {
    const { resolver, lastPlayedVideoId } = replaySession();

    const expected = parseNext(
      nonEmptyNext.at(-1)?.responseJson ?? null,
      nonEmptyNext.at(-1)?.url ?? ""
    );
    expect(expected.isContinuation).toBe(false);
    expect(expected.queueItems.length).toBeGreaterThanOrEqual(25);

    const queue = resolver.getQueue();
    expect(queue.length).toBe(expected.queueItems.length);
    expect(queue.map((item) => item.videoId)).toEqual(
      expected.queueItems.map((item) => item.videoId)
    );
    expect(new Set(queue.map((item) => item.videoId)).size).toBe(queue.length);
    expect(lastPlayedVideoId).not.toBeNull();
    expect(resolver.getCurrentVideoId()).toBe(lastPlayedVideoId);
  });

  it("ignores every empty non-continuation /next response", () => {
    const { emptyNextEffects } = replaySession();

    expect(emptyNextEffects.length).toBeGreaterThan(0);
    for (const { effects, file } of emptyNextEffects) {
      expect(effects, file).toBe(0);
    }
  });
});

describe("recorded browse shelves", () => {
  const browseFiles = recorded.filter(
    (fixture) => fixture.endpoint === "browse"
  );

  it("parses the real lyrics shelf as static lyrics", () => {
    const lyricsFile = browseFiles.find((fixture) =>
      fixture.file.endsWith("-browse-7.json")
    );
    expect(lyricsFile).toBeDefined();

    const parsed = parseBrowseLyrics(lyricsFile?.responseJson ?? null);
    expect(parsed.kind).toBe("static");
    if (parsed.kind !== "static") {
      return;
    }
    expect(parsed.lyrics.text).toContain("Houdini");
  });

  it("rejects editorial description shelves as no lyrics", () => {
    const editorial = browseFiles.filter((fixture) =>
      fixture.file.endsWith("-browse-4.json")
    );
    expect(editorial).toHaveLength(1);

    for (const fixture of editorial) {
      expect(
        parseBrowseLyrics(fixture.responseJson ?? null),
        fixture.file
      ).toEqual({ kind: "none" });
    }
  });

  it("treats every recorded browse response except the lyrics shelf as none", () => {
    for (const fixture of browseFiles) {
      if (fixture.file.endsWith("-browse-7.json")) {
        continue;
      }
      expect(
        parseBrowseLyrics(fixture.responseJson ?? null),
        fixture.file
      ).toEqual({ kind: "none" });
    }
  });
});
