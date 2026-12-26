/**
 * LRCLIB: the request and the LRC parser, as pure functions over plain data.
 *
 * Ported from pear-desktop's `synced-lyrics` provider (`providers/LRCLib.ts` and
 * `parsers/lrc.ts`), which is where the request shape and the timestamp grammar
 * come from, and trimmed to what this app needs: one provider, one answer
 * ("timed lines, or nothing"), no scoring weights and no word-level timing.
 *
 * Nothing here fetches, reads config or touches the store: `./provider` owns the
 * network call and `./component` owns the store write, which is what lets both
 * be tested without a request or a store.
 *
 * Shapes are structural rather than imported from `@lounge/core`: a plugin owns
 * no dependency on the app's types, and `TimedLine` is field-for-field the
 * store's `TimedLyric`.
 */

/** One timed lyric line, as the store carries it. */
export interface TimedLine {
  readonly text: string;
  readonly startTimeMs: number;
}

/** The track facts one lookup is built from. */
export interface LrclibQuery {
  readonly artist: string;
  readonly title: string;
  /** Whole seconds; `0` means "unknown", which drops the parameter. */
  readonly durationSeconds: number;
}

/** Every request goes to this one host (documented in the README's privacy note). */
export const LRCLIB_ORIGIN = "https://lrclib.net";

/**
 * LRCLIB asks clients to identify themselves in the `User-Agent` header; the
 * generic-client allowance is half of an identified one (lrclib.net/docs).
 */
export const LRCLIB_USER_AGENT =
  "Lounge v0.0.0 (https://github.com/lounge-music/lounge)";

/**
 * Auto-generated YouTube Music channels are named `"<Artist> - Topic"`, and the
 * artist LRCLIB knows is the part before the suffix.
 */
const TOPIC_SUFFIX = /\s+-\s+topic$/iu;

/** Bracket noise around a title that LRCLIB never has in its own `trackName`. */
const TITLE_NOISE =
  /\s*[([][^)\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|remaster(?:ed)?|hd|4k|mv)\b[^)\]]*[)\]]/giu;

/** The artist string to search with: `"Rick Astley - Topic"` -> `"Rick Astley"`. */
export const artistFor = (author: string): string =>
  author.replace(TOPIC_SUFFIX, "").trim();

/** The title to search with: `"Song (Official Video)"` -> `"Song"`. */
export const titleFor = (title: string): string => {
  const cleaned = title
    .replaceAll(TITLE_NOISE, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
  // A title that is nothing but noise stays as it was: half a query is better
  // than an empty one.
  return cleaned === "" ? title.trim() : cleaned;
};

const searchParams = (query: LrclibQuery): URLSearchParams =>
  new URLSearchParams({
    artist_name: query.artist,
    track_name: query.title,
  });

/**
 * The exact-match lookup: `/api/get` answers one record or 404, and its
 * `duration` parameter (seconds) is matched with a tolerance the server owns.
 */
export const lrclibGetUrl = (query: LrclibQuery): string => {
  const params = searchParams(query);
  if (query.durationSeconds > 0) {
    params.set("duration", String(Math.round(query.durationSeconds)));
  }
  return `${LRCLIB_ORIGIN}/api/get?${params.toString()}`;
};

/** The structured fallback: `/api/search` answers an array, best match first. */
export const lrclibSearchUrl = (query: LrclibQuery): string =>
  `${LRCLIB_ORIGIN}/api/search?${searchParams(query).toString()}`;

/**
 * The loose fallback: one free-text query, for a record whose `artistName` does
 * not match ours (`"Artist feat. X"` against `"Artist"`), which the two
 * structured endpoints would both miss.
 */
export const lrclibLooseSearchUrl = (query: LrclibQuery): string =>
  `${LRCLIB_ORIGIN}/api/search?${new URLSearchParams({
    q: `${query.artist} ${query.title}`.trim(),
  }).toString()}`;

/** How far a search result's duration may be from the track before it is junk. */
const SEARCH_DURATION_TOLERANCE_SECONDS = 15;

/** The two fields of a record this plugin reads. */
interface LrclibRecord {
  readonly syncedLyrics: string;
  readonly duration: number | null;
}

/**
 * One raw record, or `null` when the shape is not a lyrics record.
 *
 * A record with `syncedLyrics: null` (instrumental, or plain-only) is kept: it
 * is an answer — "no timed lyrics" — and the selection below needs to skip it
 * rather than mistake it for a malformed payload.
 */
const toRecord = (value: unknown): LrclibRecord | null => {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  // Read the two fields by name rather than through a dictionary type: `in`
  // narrows to exactly the property asked for, and the value stays `unknown`
  // until the checks below accept it.
  const synced = "syncedLyrics" in value ? value.syncedLyrics : undefined;
  if (typeof synced !== "string") {
    return null;
  }
  const duration = "duration" in value ? value.duration : undefined;
  return {
    duration:
      typeof duration === "number" && Number.isFinite(duration)
        ? duration
        : null,
    syncedLyrics: synced,
  };
};

/** The LRC text of a `/api/get` answer, or `null` when it carries none. */
export const pickFromGet = (payload: unknown): string | null => {
  const record = toRecord(payload);
  if (record === null || record.syncedLyrics.trim() === "") {
    return null;
  }
  return record.syncedLyrics;
};

/**
 * The LRC text of the best `/api/search` hit, or `null`.
 *
 * LRCLIB's search is ordered by relevance, and the task's rule is "the first
 * result that has synced lyrics". The one refinement is duration: a cover or a
 * live version that ranks higher would caption the wrong recording, so among
 * the timed hits the closest duration wins, and anything more than
 * {@link SEARCH_DURATION_TOLERANCE_SECONDS} away is refused instead of shown
 * (the same gate pear-desktop applies).
 */
export const pickFromSearch = (
  payload: unknown,
  durationSeconds: number
): string | null => {
  if (!Array.isArray(payload)) {
    return null;
  }
  const timed = payload
    .map(toRecord)
    .filter(
      (record): record is LrclibRecord =>
        record !== null && record.syncedLyrics.trim() !== ""
    );
  const [first] = timed;
  if (first === undefined) {
    return null;
  }
  if (durationSeconds <= 0) {
    return first.syncedLyrics;
  }

  let best: LrclibRecord | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const record of timed) {
    if (record.duration === null) {
      continue;
    }
    const delta = Math.abs(record.duration - durationSeconds);
    if (delta < bestDelta) {
      best = record;
      bestDelta = delta;
    }
  }
  if (best === null) {
    return first.syncedLyrics;
  }
  return bestDelta <= SEARCH_DURATION_TOLERANCE_SECONDS
    ? best.syncedLyrics
    : null;
};

/**
 * An LRC timestamp: `[mm:ss]`, `[mm:ss.x]`, `[mm:ss.xx]`, `[mm:ss.xxx]`, and the
 * `[mm:ss:xx]` variant some writers emit. One line may carry several, which is
 * how a repeated chorus is written; each becomes its own line.
 */
const TIMESTAMP =
  /\[(?<minutes>\d+):(?<seconds>\d{1,2})(?:[.:](?<fraction>\d{1,3}))?\]/gu;

/** Fraction digits to milliseconds: `.8` is 800ms, `.83` 830ms, `.834` 834ms. */
const fractionMs = (digits: string | undefined): number => {
  if (digits === undefined) {
    return 0;
  }
  // `Number.parseInt` on a `/^\d{1,3}$/`-shaped string: the truncation is the
  // radix-10 parse, not a coercion of anything else.
  return Math.trunc(Number(digits.padEnd(3, "0")));
};

/**
 * Parse LRC text into sorted, de-duplicated timed lines.
 *
 * Rules, all of them deliberate:
 * - a line without a timestamp (metadata tags such as `[ar:…]`, prose) is not a
 *   lyric line and is skipped;
 * - a timestamp with no text is skipped too: this panel highlights rows, and an
 *   empty row is nothing to highlight;
 * - `[offset:…]` is ignored rather than applied: LRCLIB records that use it are
 *   rare, and guessing the sign convention of a tag we cannot check is worse
 *   than the few hundred milliseconds it would correct;
 * - the result is sorted by start time, because the panel's active-line lookup
 *   is a binary search and presumes ascending order.
 */
export const parseLrc = (text: string): readonly TimedLine[] => {
  const lines: TimedLine[] = [];

  for (const rawLine of text.split("\n")) {
    const row = rawLine.trim();
    if (!row.includes("[")) {
      continue;
    }
    const starts: number[] = [];
    for (const match of row.matchAll(TIMESTAMP)) {
      const { minutes = "", seconds = "", fraction } = match.groups ?? {};
      if (Math.trunc(Number(seconds)) > 59) {
        continue;
      }
      starts.push(
        Math.trunc(Number(minutes)) * 60_000 +
          Math.trunc(Number(seconds)) * 1000 +
          fractionMs(fraction)
      );
    }
    if (starts.length === 0) {
      continue;
    }
    const lyric = row.replaceAll(TIMESTAMP, "").trim();
    if (lyric === "") {
      continue;
    }
    for (const startTimeMs of starts) {
      lines.push({ startTimeMs, text: lyric });
    }
  }

  lines.sort((left, right) => left.startTimeMs - right.startTimeMs);

  const seen = new Set<string>();
  return lines.filter((line) => {
    const key = `${line.startTimeMs}\u0000${line.text}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};
