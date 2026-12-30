import path from "node:path";

import {
  classifyEndpoint,
  heartbeatVideoId,
  NO_LYRICS,
  parseBrowseLyrics,
  parseNext,
  parsePlayer,
  parseTranscript,
} from "@lounge/core";
import { describe, expect, it } from "vitest";

import {
  FIXTURE_NAMES,
  fixturePath,
  isFixtureName,
  loadFixture,
  loadFixtureJson,
} from "./fixtures";
import { HEARTBEAT_URL, NEXT_CONTINUATION_URL, NEXT_URL } from "./support/urls";

/**
 * Fixture library integrity.
 *
 * These assertions pin the INTENT of each fixture, so a scenario that later
 * reads a fixture differently fails here first with a clear message instead of
 * producing a confusing expectation mismatch two files away.
 */

describe("fixture library", () => {
  it("loads every declared fixture and caches the parsed object", () => {
    for (const name of FIXTURE_NAMES) {
      const fixture = loadFixture(name);

      expect(fixture, name).toBeTypeOf("object");
      expect(loadFixture(name), `${name} is cached`).toBe(fixture);
      expect(fixturePath(name).endsWith(path.join(`${name}.json`)), name).toBe(
        true
      );
    }
  });

  it("recognises only declared fixture names", () => {
    expect(isFixtureName("player/canonical")).toBe(true);
    expect(isFixtureName("player/does-not-exist")).toBe(false);
  });

  describe("player family", () => {
    it("canonical response carries the primary track facts", () => {
      const info = parsePlayer(loadFixtureJson("player/canonical"));

      expect(info?.videoId).toBe("dQw4w9WgXcQ");
      expect(info?.lengthSeconds).toBe(213);
      expect(info?.thumbnails).toHaveLength(2);
      expect(info?.playabilityStatus).toStrictEqual({
        status: "OK",
        reason: null,
      });
    });

    it("framework-updates variant survives deep arrays and reports unplayable", () => {
      const info = parsePlayer(loadFixtureJson("player/framework-updates"));

      // The first `videoDetails` in the tree has no videoId and must be skipped.
      expect(info?.videoId).toBe("kXYiU_JCYtU");
      expect(info?.lengthSeconds).toBe(185);
      expect(info?.title).toBe("Sample Song 2");
      expect(info?.playabilityStatus?.status).toBe("UNPLAYABLE");
    });

    it("prefetch variant advertises a length the real playback never has", () => {
      const prefetch = parsePlayer(loadFixtureJson("player/prefetch-mismatch"));
      const typed = loadFixture("player/prefetch-mismatch");
      const actual = parseNext(
        loadFixtureJson("next/initial-queue"),
        NEXT_URL
      ).queueItems.find((item) => item.videoId === prefetch?.videoId);

      // The typed view of the same cached fixture, for the assertion that matters.
      expect(typed.playerResponse?.videoDetails?.lengthSeconds).toBe(999);
      expect(prefetch?.lengthSeconds).toBe(999);
      expect(actual?.lengthSeconds).toBe(281);
      expect(prefetch?.lengthSeconds).not.toBe(actual?.lengthSeconds);
    });
  });

  describe("next family", () => {
    it("initial queue exposes renderers and excludes counterparts", () => {
      const parsed = parseNext(loadFixtureJson("next/initial-queue"), NEXT_URL);

      expect(parsed.isContinuation).toBe(false);
      expect(parsed.queueItems.map((item) => item.videoId)).toStrictEqual([
        "dQw4w9WgXcQ",
        "kXYiU_JCYtU",
        "kJQP7kiw5Fk",
      ]);
      expect(parsed.queueItems.map((item) => item.lengthSeconds)).toStrictEqual(
        [213, 185, 281]
      );
    });

    it("continuation fixture repeats one item to force deduplication", () => {
      const parsed = parseNext(
        loadFixtureJson("next/continuation-append"),
        NEXT_CONTINUATION_URL
      );

      expect(parsed.isContinuation).toBe(true);
      expect(parsed.queueItems.map((item) => item.videoId)).toStrictEqual([
        "fJ9rUzIMcZQ",
        "dQw4w9WgXcQ",
      ]);
    });

    it("deep-nested variant is found at any depth", () => {
      const parsed = parseNext(loadFixtureJson("next/deep-nested"), NEXT_URL);

      expect(parsed.queueItems.map((item) => item.videoId)).toStrictEqual([
        "5NV6Rdv1a3I",
        "7wtfhZwyrcc",
      ]);
    });

    it("restricted variant keeps a repeated item and ignores the ad's details", () => {
      const parsed = parseNext(
        loadFixtureJson("next/restricted-item"),
        NEXT_URL
      );

      // The same song twice is a real queue shape, not a parser artefact.
      expect(parsed.queueItems.map((item) => item.videoId)).toStrictEqual([
        "dQw4w9WgXcQ",
        "dQw4w9WgXcQ",
      ]);
      // The embedded videoDetails describes the ad, so it is not a queue entry.
      expect(
        parsed.queueItems.some((item) => item.videoId === "adVideoExample")
      ).toBe(false);
    });

    it("restricted variant skips the empty thumbnail record and normalises URLs", () => {
      const [first, second] = parseNext(
        loadFixtureJson("next/restricted-item"),
        NEXT_URL
      ).queueItems;
      const thumbnail = {
        height: 90,
        url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/default.jpg",
        width: 120,
      };

      expect(first?.thumbnails).toStrictEqual([thumbnail]);
      expect(second?.thumbnails).toStrictEqual([thumbnail]);
    });

    it("restricted variant's junk clock text yields zero, not a fake duration", () => {
      const parsed = parseNext(
        loadFixtureJson("next/restricted-item"),
        NEXT_URL
      );

      expect(parsed.queueItems.map((item) => item.lengthSeconds)).toStrictEqual(
        [0, 0]
      );
    });

    it("refresh variant shares no video with the initial queue", () => {
      const initial = parseNext(
        loadFixtureJson("next/initial-queue"),
        NEXT_URL
      );
      const refresh = parseNext(
        loadFixtureJson("next/refresh-queue"),
        NEXT_URL
      );

      expect(refresh.isContinuation).toBe(false);
      expect(refresh.queueItems.map((item) => item.videoId)).toStrictEqual([
        "y6120QOlsfU",
        "9bZkp7q19f0",
      ]);

      const initialIds = new Set(
        initial.queueItems.map((item) => item.videoId)
      );

      expect(
        refresh.queueItems.some((item) => initialIds.has(item.videoId))
      ).toBe(false);
    });
  });

  describe("browse family", () => {
    it("timed variant arrives out of order with string timestamps and a duplicate", () => {
      const parsed = parseBrowseLyrics(loadFixtureJson("browse/lyrics-timed"));

      expect(parsed.kind).toBe("timed");

      if (parsed.kind !== "timed") {
        return;
      }

      expect(parsed.lines).toStrictEqual([
        { startTimeMs: 0, text: "First line arrives last" },
        { startTimeMs: 4200, text: "Second line, offset form" },
        { startTimeMs: 9000, text: "Third line arrives first" },
      ]);
    });

    it("static variant lives in a description shelf", () => {
      expect(
        parseBrowseLyrics(loadFixtureJson("browse/lyrics-static-shelf"))
      ).toStrictEqual({
        kind: "static",
        lyrics: {
          kind: "static",
          text: "Static line one\nStatic line two",
        },
      });
    });

    it("none variant has no lyrics renderer at all", () => {
      expect(
        parseBrowseLyrics(loadFixtureJson("browse/lyrics-none"))
      ).toStrictEqual(NO_LYRICS);
    });

    it("transcript variant is not mistaken for lyrics", () => {
      expect(
        parseBrowseLyrics(loadFixtureJson("browse/transcript"))
      ).toStrictEqual(NO_LYRICS);
    });
  });

  describe("transcript family", () => {
    it("timed variant sorts cues, deduplicates them and coerces string offsets", () => {
      expect(
        parseTranscript(loadFixtureJson("browse/transcript-timed"))
      ).toStrictEqual({
        kind: "timed",
        lines: [
          { startTimeMs: 0, text: "First line arrives last" },
          { startTimeMs: 4200, text: "Second line, plain text" },
          { startTimeMs: 9000, text: "Third line arrives first" },
        ],
      });
    });

    it("junk variant keeps only the cue with a usable offset and text", () => {
      expect(
        parseTranscript(loadFixtureJson("browse/transcript-junk-timestamps"))
      ).toStrictEqual({
        kind: "timed",
        lines: [{ startTimeMs: 8200, text: "Only surviving line" }],
      });
    });

    it("search-panel variant carries the same cues in segment renderers", () => {
      const parsed = parseTranscript(loadFixtureJson("browse/transcript"));

      expect(parsed.kind).toBe("timed");

      if (parsed.kind !== "timed") {
        return;
      }

      expect(parsed.lines).toStrictEqual([
        { startTimeMs: 0, text: "Sample lyric line one" },
        { startTimeMs: 4200, text: "Sample lyric line two" },
      ]);
    });
  });

  describe("heartbeat family", () => {
    it("plain body exposes the authoritative videoId", () => {
      expect(heartbeatVideoId(loadFixtureJson("heartbeat/playing"))).toBe(
        "dQw4w9WgXcQ"
      );
      expect(heartbeatVideoId(loadFixtureJson("heartbeat/queue-only"))).toBe(
        "fJ9rUzIMcZQ"
      );
    });

    it("nested videoId is classified as heartbeat traffic but yields no id", () => {
      const body = loadFixtureJson("heartbeat/nested-video-id");

      expect(classifyEndpoint(HEARTBEAT_URL, body)).toBe("heartbeat");
      expect(heartbeatVideoId(body)).toBeNull();
    });
  });
});
