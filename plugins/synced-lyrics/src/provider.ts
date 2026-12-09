/**
 * The lookup: LRCLIB in, timed lines or nothing out.
 *
 * One `AbortController` covers the whole lookup (all fallbacks share one
 * deadline) and `fetch` is injected, so the timing and the fallback order are
 * both testable against fakes with no network and no clock.
 *
 * Fallback order, narrowest first:
 * 1. `/api/get` — exact artist + title + duration, one record or 404;
 * 2. `/api/search` with `artist_name` + `track_name` — handles a record filed
 *    under a slightly different title;
 * 3. `/api/search` with one free-text `q` — handles a record filed under a
 *    different artist spelling (`feat.`, `&`, a duo split into two names).
 *
 * A failed request is not fatal: the next tier is still tried, and only a
 * lookup that ends with nothing AND an error is reported to the caller (the
 * component logs it once). "No timed lyrics" is an ordinary answer, not an
 * error.
 */
import {
  LRCLIB_USER_AGENT,
  lrclibGetUrl,
  lrclibLooseSearchUrl,
  lrclibSearchUrl,
  parseLrc,
  pickFromGet,
  pickFromSearch,
} from "./lrclib";
import type { LrclibQuery, TimedLine } from "./lrclib";

/** The slice of a `Response` this module reads. */
export interface LyricsResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly json: () => Promise<unknown>;
}

/** `fetch`, narrowed to what the lookup uses (so a test can hand in a fake). */
export type LyricsFetch = (
  url: string,
  init: {
    readonly headers: Readonly<Record<string, string>>;
    readonly signal: AbortSignal;
  }
) => Promise<LyricsResponse>;

export interface FetchTimedLyricsOptions {
  readonly fetch: LyricsFetch;
  /** Deadline for the whole lookup, all fallbacks included. */
  readonly timeoutMs?: number;
  readonly userAgent?: string;
}

/** Five seconds: a lyric panel that arrives late is worse than one that says "none". */
export const DEFAULT_TIMEOUT_MS = 5000;

/** One request, or `undefined` when it produced no JSON (404 counts as none). */
const readJson = async (
  url: string,
  options: FetchTimedLyricsOptions,
  signal: AbortSignal
): Promise<unknown> => {
  const response = await options.fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": options.userAgent ?? LRCLIB_USER_AGENT,
    },
    signal,
  });
  // `404` is LRCLIB's "no such record": an answer, not a failure.
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`LRCLIB answered HTTP ${response.status}`);
  }
  return await response.json();
};

/**
 * Timed lyrics for one track, or `null` when LRCLIB has none.
 *
 * Throws only when every tier failed for a reason that was not "no record" —
 * the caller decides whether that is worth a log line.
 */
export const fetchTimedLyrics = async (
  query: LrclibQuery,
  options: FetchTimedLyricsOptions
): Promise<readonly TimedLine[] | null> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let failure: unknown;

  const attempt = async (url: string): Promise<readonly TimedLine[]> => {
    try {
      const payload = await readJson(url, options, controller.signal);
      return payload === undefined
        ? []
        : parseLrc(pickFor(url, payload, query.durationSeconds));
    } catch (error: unknown) {
      failure ??= error;
      return [];
    }
  };

  try {
    // Sequential on purpose (LRCLIB asks clients to), each tier only when the
    // previous one came back empty. An expired deadline skips the rest: no
    // later tier can answer once the signal is aborted, and the failure that
    // aborted it is what the caller needs to hear about.
    const exact = await attempt(lrclibGetUrl(query));
    if (exact.length > 0) {
      return exact;
    }
    if (!controller.signal.aborted) {
      const structured = await attempt(lrclibSearchUrl(query));
      if (structured.length > 0) {
        return structured;
      }
    }
    if (!controller.signal.aborted) {
      const loose = await attempt(lrclibLooseSearchUrl(query));
      if (loose.length > 0) {
        return loose;
      }
    }
  } finally {
    clearTimeout(timer);
  }

  if (failure instanceof Error) {
    throw failure;
  }
  if (failure !== undefined) {
    // LRCLIB's own failures are `Error`s; only a caller's custom `fetch` can
    // reject with something else, and that value has no message to inherit.
    throw new Error(
      typeof failure === "string" ? failure : "LRCLIB lookup failed"
    );
  }
  return null;
};

/**
 * The LRC text of one payload, by which endpoint produced it.
 *
 * A `/api/get` answer is one object, a `/api/search` answer an array; the
 * pickers are told apart here rather than guessed at inside the parsers.
 *
 * The track's own duration is what the search pick's tolerance gate compares
 * against, so it is threaded through rather than left at 0 — a `0` there would
 * disable the gate and caption the wrong recording silently. `0` from the query
 * ("duration unknown") still means "first timed hit", as it does everywhere.
 */
const pickFor = (
  url: string,
  payload: unknown,
  durationSeconds: number
): string =>
  url.includes("/api/get")
    ? (pickFromGet(payload) ?? "")
    : (pickFromSearch(payload, durationSeconds) ?? "");
