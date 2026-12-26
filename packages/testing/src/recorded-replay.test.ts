import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  createNowPlayingResolver,
  deepFindAll,
  heartbeatVideoId,
  isRecord,
  NO_LYRICS,
  parseBrowseLyrics,
  parseNext,
  parsePlayer,
  readText,
} from "@lounge/core";
import type { JsonValue } from "@lounge/core";
import { describe, expect, it } from "vitest";

import { loadFixtureJson } from "./fixtures";
import { networkRequest, networkResponse } from "./support/network-events";

/**
 * Replay of REAL, redacted YouTube Music traffic. Expectations are derived
 * from the recording, never from the titles or artists it happens to contain.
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

/**
 * Recorded traffic is real personal session data: it is gitignored and exists
 * only on machines where someone ran the fixture recorder. Without it, these
 * tests skip — the committed suite must never depend on local recordings.
 */
const HAS_RECORDED_FIXTURES = existsSync(RECORDED_DIRECTORY);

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
  HAS_RECORDED_FIXTURES ? buildRecorded() : [];

const buildRecorded = (): readonly RecordedFixture[] =>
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

const descriptionShelves = (fixture: RecordedFixture): readonly unknown[] =>
  deepFindAll(fixture.responseJson ?? null, "musicDescriptionShelfRenderer");

/** True when a description shelf attributes its content ("Source: ..."). */
const attributesSource = (fixture: RecordedFixture): boolean =>
  descriptionShelves(fixture).some(
    (shelf) => isRecord(shelf) && readText(shelf.footer).length > 0
  );

/** Replays the whole recording and returns the resolver plus what was seen. */
const replaySession = () => {
  const resolver = createNowPlayingResolver();
  const emptyNextEffects: { file: string; effects: number }[] = [];
  let clock = 0;
  let lastSignalVideoId: string | null = null;

  for (const fixture of recorded) {
    clock += 1;
    if (fixture.endpoint === "heartbeat") {
      const videoId = heartbeatVideoId(fixture.requestJson);
      if (videoId !== null) {
        lastSignalVideoId = videoId;
      }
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
    lastSignalVideoId = info.videoId;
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

  return { emptyNextEffects, lastSignalVideoId, resolver };
};

describe.skipIf(!HAS_RECORDED_FIXTURES)("recorded real-traffic replay", () => {
  it("loads the recorded session in filename order", () => {
    expect(recorded.length).toBeGreaterThan(0);
    expect(recorded.map((fixture) => fixture.file)).toStrictEqual(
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
    const { resolver, lastSignalVideoId } = replaySession();

    const expected = parseNext(
      nonEmptyNext.at(-1)?.responseJson ?? null,
      nonEmptyNext.at(-1)?.url ?? ""
    );

    expect(expected.isContinuation).toBe(false);
    expect(expected.queueItems.length).toBeGreaterThanOrEqual(25);

    const queue = resolver.getQueue();

    expect(queue).toHaveLength(expected.queueItems.length);
    expect(queue.map((item) => item.videoId)).toStrictEqual(
      expected.queueItems.map((item) => item.videoId)
    );
    expect(new Set(queue.map((item) => item.videoId)).size).toBe(queue.length);
    expect(lastSignalVideoId).not.toBeNull();
    expect(resolver.getCurrentVideoId()).toBe(lastSignalVideoId);
  });

  it("ignores every empty non-continuation /next response", () => {
    const { emptyNextEffects } = replaySession();

    expect(emptyNextEffects.length).toBeGreaterThan(0);

    for (const { effects, file } of emptyNextEffects) {
      expect(effects, file).toBe(0);
    }
  });
});

describe.skipIf(!HAS_RECORDED_FIXTURES)("recorded browse shelves", () => {
  const browseFiles = recorded.filter(
    (fixture) => fixture.endpoint === "browse"
  );

  // Every expectation below is derived from the recording itself: no title,
  // artist or lyric line from the captured session is ever named in this file.
  it("parses recorded shelves with a source footer as the static payload shape", () => {
    const withLyrics = browseFiles.filter(
      (fixture) =>
        parseBrowseLyrics(fixture.responseJson ?? null).kind === "static"
    );

    expect(withLyrics.length).toBeGreaterThan(0);

    for (const fixture of withLyrics) {
      const parsed = parseBrowseLyrics(fixture.responseJson ?? null);

      expect(parsed.kind, fixture.file).toBe("static");

      if (parsed.kind !== "static") {
        continue;
      }

      expect(parsed.lyrics.text.length, fixture.file).toBeGreaterThan(0);
    }
  });

  it("rejects description shelves that carry no source footer", () => {
    const editorial = browseFiles.filter(
      (fixture) =>
        descriptionShelves(fixture).length > 0 && !attributesSource(fixture)
    );

    for (const fixture of editorial) {
      expect(
        parseBrowseLyrics(fixture.responseJson ?? null),
        fixture.file
      ).toStrictEqual(NO_LYRICS);
    }
  });

  it("reads a shelf as lyrics exactly when it attributes its source", () => {
    for (const fixture of browseFiles) {
      const parsed = parseBrowseLyrics(fixture.responseJson ?? null);

      expect(parsed.kind === "static", fixture.file).toBe(
        attributesSource(fixture)
      );
    }
  });
});

describe.skipIf(!HAS_RECORDED_FIXTURES)(
  "recorded browse responses are not a lyrics verdict",
  () => {
    const browseFiles = recorded.filter(
      (fixture) => fixture.endpoint === "browse"
    );
    const withoutLyricsRenderer = browseFiles.filter(
      (fixture) =>
        deepFindAll(fixture.responseJson ?? null, "lyricsData").length === 0
    );
    const shelfOnly = withoutLyricsRenderer.filter(
      (fixture) => descriptionShelves(fixture).length > 0
    );
    const GET_LYRICS_URL =
      "https://music.youtube.com/youtubei/v1/get_lyrics?prettyPrint=false";
    const BROWSE_URL =
      "https://music.youtube.com/youtubei/v1/browse?prettyPrint=false";

    const showingLyrics = (payload: JsonValue) => {
      const resolver = createNowPlayingResolver();
      resolver.handleResponse(
        networkResponse("get_lyrics", GET_LYRICS_URL, payload)
      );
      return resolver;
    };

    it("contains browse traffic with and without a description shelf", () => {
      expect(withoutLyricsRenderer.length).toBeGreaterThan(0);
      expect(shelfOnly.length).toBeGreaterThan(0);
    });

    it("keeps showing lyrics through every browse response lacking the lyrics renderer", () => {
      const timed = loadFixtureJson("browse/lyrics-timed");
      for (const fixture of withoutLyricsRenderer) {
        const resolver = showingLyrics(timed);

        expect(
          resolver.handleResponse(
            networkResponse("browse", fixture.url, fixture.responseJson)
          ),
          fixture.file
        ).toStrictEqual([]);
        // Still the original lyrics: re-applying them is a no-op.
        expect(
          resolver.handleResponse(
            networkResponse("get_lyrics", GET_LYRICS_URL, timed)
          ),
          fixture.file
        ).toStrictEqual([]);
      }
    });

    it("never turns a recorded description shelf into static lyrics", () => {
      const staticShelf = loadFixtureJson("browse/lyrics-static-shelf");
      for (const fixture of shelfOnly) {
        const empty = createNowPlayingResolver();

        expect(
          empty.handleResponse(
            networkResponse("browse", fixture.url, fixture.responseJson)
          ),
          fixture.file
        ).toStrictEqual([]);

        // Existing static lyrics survive unchanged as well.
        const showing = showingLyrics(staticShelf);

        expect(
          showing.handleResponse(
            networkResponse("browse", fixture.url, fixture.responseJson)
          ),
          fixture.file
        ).toStrictEqual([]);
        expect(
          showing.handleResponse(
            networkResponse("get_lyrics", GET_LYRICS_URL, staticShelf)
          ),
          fixture.file
        ).toStrictEqual([]);
      }
    });

    it("still sets lyrics from a browse response carrying the lyrics renderer", () => {
      const resolver = createNowPlayingResolver();
      const effects = resolver.handleResponse(
        networkResponse(
          "browse",
          BROWSE_URL,
          loadFixtureJson("browse/lyrics-timed")
        )
      );

      expect(effects).toHaveLength(1);

      const [effect] = effects;

      expect(effect?.type).toBe("lyrics");

      if (effect?.type !== "lyrics") {
        return;
      }

      expect(effect.lyrics?.kind).toBe("timed");
    });
  }
);
