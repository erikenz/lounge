/**
 * Lyrics parser.
 *
 * Current YouTube Music delivers lyrics inside `browse` responses, not through
 * `get_lyrics`; both endpoints are routed here so either shape works.
 */

import { deepFind, deepFindAll } from "../deep-find";
import { isRecord, readNumber, readString, readText } from "../json";
import type { JsonValue } from "../json";
import type { StaticLyrics, TimedLyric } from "../types";

export type ParsedLyrics =
  | { readonly kind: "timed"; readonly lines: readonly TimedLyric[] }
  | { readonly kind: "static"; readonly lyrics: StaticLyrics }
  | { readonly kind: "none" };

export const NO_LYRICS: ParsedLyrics = { kind: "none" };

/**
 * Upper bound on timed lyric lines taken from one response.
 *
 * Lyrics are a bounded, chronological list: it is read from the start of the
 * track, so the tail is past anything a reader can reach. Stopping at the
 * limit keeps a crafted or corrupted payload from building an arbitrarily
 * large lyric list that would then be merged into the state snapshot broadcast
 * to every window.
 */
export const MAX_LYRIC_LINES = 1000;

const toTimedLine = (value: unknown): TimedLyric | null => {
  if (!isRecord(value)) {
    return null;
  }
  const text = readString(value, "text") ?? readText(value["text"]);
  const rawStartMs = readNumber(value, "startTimeMs");
  // The wire contract (see @lounge/ipc lyricsSchema) requires non-negative
  // integer start times; junk timestamps never make a lyric line.
  if (
    !text ||
    rawStartMs === null ||
    !Number.isFinite(rawStartMs) ||
    rawStartMs < 0
  ) {
    return null;
  }
  const startTimeMs = Math.round(rawStartMs);
  return { text, startTimeMs };
};

const collectFromMatch = (match: unknown, lines: TimedLyric[]): void => {
  const entries = Array.isArray(match) ? match : [match];
  for (const entry of entries) {
    const line = toTimedLine(entry);
    if (line) {
      lines.push(line);
    }
  }
};

const collectTimedLines = (responseJson: JsonValue): TimedLyric[] => {
  const lines: TimedLyric[] = [];
  const seen = new Set<string>();
  for (const lyricsData of deepFindAll(responseJson, "lyricsData")) {
    for (const match of deepFindAll(lyricsData, "lyricLine")) {
      collectFromMatch(match, lines);
    }
  }
  const unique = lines.filter((line) => {
    const key = `${line.startTimeMs}\u0000${line.text}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return unique
    .toSorted((a, b) => a.startTimeMs - b.startTimeMs)
    .slice(0, MAX_LYRIC_LINES);
};

const collectStaticLyrics = (responseJson: JsonValue): StaticLyrics | null => {
  // A description shelf is only lyrics when it attributes its source in the
  // `footer` ("Source: Musixmatch"). Editorial shelves — artist blurbs, curated
  // playlist blurbs — carry `moreButton`/`secondSubtitle` and no footer, so the
  // footer is the discriminator; no content heuristics are applied.
  for (const shelf of deepFindAll(
    responseJson,
    "musicDescriptionShelfRenderer"
  )) {
    if (!isRecord(shelf) || readText(shelf["footer"]).length === 0) {
      continue;
    }
    const text = readText(shelf["description"]);
    if (text.length > 0) {
      return { kind: "static", text };
    }
  }
  return null;
};

export const parseBrowseLyrics = (responseJson: JsonValue): ParsedLyrics => {
  const lines = collectTimedLines(responseJson);
  if (lines.length > 0) {
    return { kind: "timed", lines };
  }
  const staticLyrics = collectStaticLyrics(responseJson);
  if (staticLyrics) {
    return { kind: "static", lyrics: staticLyrics };
  }
  return NO_LYRICS;
};

/** True when the payload contains any lyrics renderer at all. */
export const hasLyricsRenderer = (responseJson: JsonValue): boolean =>
  deepFind(responseJson, "lyricsData") !== undefined;
