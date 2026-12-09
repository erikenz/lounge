import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { JsonValue } from "@lounge/core";

/**
 * Fixture library for the Lounge integration layer.
 *
 * Every fixture is a synthetic YouTube Music (InnerTube) payload, captured shape
 * by shape rather than copied from a session, so a parser change can be judged
 * against a payload whose intent is documented here.
 *
 * The fixtures live in `fixtures/` next to this file and are read from disk (not
 * imported) so other packages and tools can reuse the exact same bytes without
 * depending on this package's TypeScript build:
 *
 * ```ts
 * import { loadFixture } from "@lounge/testing/fixtures";
 *
 * const player = loadFixture("player/canonical");
 * ```
 */

const FIXTURES_DIRECTORY = fileURLToPath(
  new URL("../fixtures/", import.meta.url)
);

/** Every fixture name, i.e. its path inside `fixtures/` without `.json`. */
export const FIXTURE_NAMES = [
  "browse/lyrics-none",
  "browse/lyrics-static-shelf",
  "browse/lyrics-timed",
  "browse/transcript",
  "browse/transcript-junk-timestamps",
  "browse/transcript-timed",
  "heartbeat/nested-video-id",
  "heartbeat/playing",
  "heartbeat/queue-only",
  "next/continuation-append",
  "next/deep-nested",
  "next/initial-queue",
  "next/refresh-queue",
  "next/restricted-item",
  "player/canonical",
  "player/framework-updates",
  "player/prefetch-mismatch",
] as const;

export type FixtureName = (typeof FIXTURE_NAMES)[number];

export type FixtureFamily = FixtureName extends `${infer Family}/${string}`
  ? Family
  : never;

export interface ThumbnailFixture {
  readonly height: number;
  readonly url: string;
  readonly width: number;
}

/** `videoDetails` as it appears in a `player` response. */
export interface VideoDetailsFixture {
  readonly author: string;
  readonly isLiveContent?: boolean;
  /** YouTube sends this as a number and, on some surfaces, as a string. */
  readonly lengthSeconds: number | string;
  readonly thumbnail?: { readonly thumbnails: readonly ThumbnailFixture[] };
  readonly title: string;
  readonly videoId: string;
}

export interface PlayabilityFixture {
  readonly playableInEmbed?: boolean;
  readonly reason?: string;
  readonly status: string;
}

/** A `player` response: details about a video, never an assertion of playback. */
export interface PlayerFixture {
  readonly frameworkUpdates?: JsonValue;
  readonly onResponseReceivedActions?: readonly JsonValue[];
  readonly playerResponse?: {
    readonly playabilityStatus?: PlayabilityFixture;
    readonly videoDetails?: VideoDetailsFixture;
  };
  readonly playabilityStatus?: PlayabilityFixture;
  readonly responseContext?: JsonValue;
}

/** A `next` response: the queue, initial or via continuation. */
export interface NextFixture {
  readonly continuationContents?: JsonValue;
  readonly contents?: JsonValue;
  readonly payload?: JsonValue;
  /** An ad-ified video can carry player-shaped details inside `next`. */
  readonly playerResponse?: JsonValue;
  readonly responseContext?: JsonValue;
}

/** A `browse` response: lyrics live in `frameworkUpdates` or a description shelf. */
export interface BrowseFixture {
  readonly contents?: JsonValue;
  readonly frameworkUpdates?: JsonValue;
  readonly responseContext?: JsonValue;
}

/** A `get_transcript` response; shaped like a browse response but carries segments. */
export interface TranscriptFixture {
  readonly actions?: readonly JsonValue[];
}

/** A heartbeat request body: plain JSON, the authoritative "audio playing" signal. */
export interface HeartbeatFixture {
  readonly sequenceNumber: number;
  readonly videoId: string;
  readonly [key: string]: JsonValue | undefined;
}

/** A youtubei body whose `videoId` is nested, so it must not count as a heartbeat. */
export interface NestedVideoIdFixture {
  readonly context?: JsonValue;
  readonly playbackContext?: JsonValue;
  readonly sequenceNumber?: number;
}

/** Fixture name to the shape the scenarios assert on. */
export interface FixturesByName {
  readonly "browse/lyrics-none": BrowseFixture;
  readonly "browse/lyrics-static-shelf": BrowseFixture;
  readonly "browse/lyrics-timed": BrowseFixture;
  readonly "browse/transcript": TranscriptFixture;
  readonly "browse/transcript-junk-timestamps": TranscriptFixture;
  readonly "browse/transcript-timed": TranscriptFixture;
  readonly "heartbeat/nested-video-id": NestedVideoIdFixture;
  readonly "heartbeat/playing": HeartbeatFixture;
  readonly "heartbeat/queue-only": HeartbeatFixture;
  readonly "next/continuation-append": NextFixture;
  readonly "next/deep-nested": NextFixture;
  readonly "next/initial-queue": NextFixture;
  readonly "next/refresh-queue": NextFixture;
  readonly "next/restricted-item": NextFixture;
  readonly "player/canonical": PlayerFixture;
  readonly "player/framework-updates": PlayerFixture;
  readonly "player/prefetch-mismatch": PlayerFixture;
}

const cache = new Map<FixtureName, JsonValue>();

/** Absolute path of one fixture file; useful for negative/IO-injection tests. */
export const fixturePath = (name: FixtureName): string =>
  path.join(FIXTURES_DIRECTORY, `${name}.json`);

const readFixture = (name: FixtureName): JsonValue => {
  const cached = cache.get(name);
  if (cached !== undefined) {
    return cached;
  }
  const parsed = JSON.parse(
    readFileSync(fixturePath(name), "utf-8")
  ) as JsonValue;
  cache.set(name, parsed);
  return parsed;
};

/**
 * One fixture as plain JSON, the shape the parsers and network events take.
 * Successful parses are cached, so repeated loads are free and every consumer
 * shares one object (identity-stable for `===`).
 */
export const loadFixtureJson = (name: FixtureName): JsonValue =>
  readFixture(name);

/**
 * The same fixture, typed: the fixture shapes below describe the keys the
 * scenarios assert on. Hand these to ideas that validate untrusted input through
 * {@link loadFixtureJson} instead, because narrow interfaces are for assertions,
 * not for feeding shape-tolerant code.
 */
export const loadFixture = <Name extends FixtureName>(
  name: Name
): FixturesByName[Name] =>
  // SAFETY: the fixture bytes are plain JSON (see `readFixture`), so the narrow
  // shape is a documented view of data this package owns and tests below.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above; the `unknown` hop is what stops the fixture's own type from standing in for the parsed shape.
  readFixture(name) as unknown as FixturesByName[Name];

/** True when `value` is a known fixture name. */
export const isFixtureName = (value: string): value is FixtureName =>
  (FIXTURE_NAMES as readonly string[]).includes(value);
