/**
 * The lookup: a configured provider first, then the other timed sources —
 * timed lines or nothing out.
 *
 * One `AbortController` covers the whole lookup (every provider and tier shares
 * one deadline) and `fetch` is injected, so the timing and the fallback order
 * are both testable against fakes with no network and no clock.
 *
 * The provider named by the config goes first; `auto` starts on LRCLIB. When a
 * provider answers nothing, the next one is tried — a track one source lacks,
 * another may have. Inside LRCLIB the tiers stay narrowest first:
 *
 * 1. `/api/get` — exact artist + title + duration, one record or 404;
 * 2. `/api/search` with `artist_name` + `track_name` — handles a record filed
 *    under a slightly different title;
 * 3. `/api/search` with one free-text `q` — handles a record filed under a
 *    different artist spelling (`feat.`, `&`, a duo split into two names).
 *
 * A failed request is not fatal: the next tier or provider is still tried, and
 * only a lookup that ends with nothing AND an error is reported to the caller
 * (the component logs it once). "No timed lyrics" is an ordinary answer, not an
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
import {
  NETEASE_ORIGIN,
  collectNeteaseLyrics,
  collectRecordings,
  neteaseLyricUrl,
  neteaseSearchUrl,
  pickRecording,
} from "./netease";

/** The timed-lyrics sources {@link fetchTimedLyrics} can consult. */
export type LyricsProvider = "lrclib" | "netease";

/**
 * The provider the config named, as the lookup reads it.
 *
 * `auto` is not a provider here — it is the caller's "LRCLIB first, then the
 * others" order, resolved into this union by {@link providerOrder}.
 */
/**
 * The lookup order for a track.
 *
 * The named provider is asked first, with the others as its fallbacks ("auto"
 * resolves to the shared order's first). With the fallback switch off, that
 * first provider is the whole order: its answer (or its honest "nothing") is
 * what the track gets, and no other provider is asked in its place.
 *
 * @param provider - the configured default ("auto" keeps the shared order)
 * @param fallback - whether providers beyond the first may be asked
 * @returns the providers to ask, in order
 */
export const providerOrder = (
  provider: string,
  fallback: boolean
): readonly LyricsProvider[] => {
  const all: readonly LyricsProvider[] = ["lrclib", "netease"];
  const first = all.find((id) => id === provider) ?? all[0];
  if (!fallback) {
    return [first];
  }
  return [first, ...all.filter((id) => id !== first)];
};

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
    /** GET is the default; InnerTube's endpoints take POST bodies. */
    readonly method?: "GET" | "POST";
    /** The request body, for POST calls. */
    readonly body?: string;
    readonly signal: AbortSignal;
  }
) => Promise<LyricsResponse>;

export interface FetchTimedLyricsOptions {
  readonly fetch: LyricsFetch;
  /** Deadline for the whole lookup, all providers and tiers included. */
  readonly timeoutMs?: number;
  readonly userAgent?: string;
  /** Whether the lookup may continue past the configured provider. */
  readonly fallback?: boolean;
}

/**
 * One timed source's answer for one track, with the provider that supplied it.
 *
 * The payload and the picker both need the provider's name — the layer's
 * select shows the source the displayed lines came from.
 */
export interface TimedAnswer {
  readonly provider: LyricsProvider;
  readonly lines: readonly TimedLine[];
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
 * LRCLIB's timed lyrics for one track, or `[]` when it has none.
 *
 * The three tiers, narrowest first. Throws only when every tier failed for a
 * reason that was not "no record" — the caller decides whether that is worth a
 * log line.
 */
const fetchLrclib = async (
  query: LrclibQuery,
  options: FetchTimedLyricsOptions,
  controller: AbortController,
  onFirstFailure: (failure: unknown) => void
): Promise<readonly TimedLine[]> => {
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

  // Sequential on purpose (LRCLIB asks clients to), each tier only when the
  // previous one came back empty. An expired deadline skips the rest: no later
  // tier can answer once the signal is aborted, and the failure that aborted
  // it is what the caller needs to hear about.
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

  onFirstFailure(failure);
  return [];
};

/**
 * NetEase's timed lyrics for one track, or `[]` when it has none.
 *
 * Search first, recording second: the plausibility gate keeps a cover or a
 * same-words different-song hit from captioning the track, and the duration
 * tiebreaker keeps the wrong recording of a live take from winning.
 */
const fetchNetease = async (
  query: LrclibQuery,
  options: FetchTimedLyricsOptions,
  controller: AbortController,
  onFirstFailure: (failure: unknown) => void
): Promise<readonly TimedLine[]> => {
  let failure: unknown;

  const attemptJson = async (url: string): Promise<unknown> => {
    try {
      const response = await options.fetch(url, {
        headers: {
          Accept: "application/json",
          // NetEase's web API reads the browser's Referer; without it the
          // lyric endpoint answers a redirect instead of JSON.
          Referer: `${NETEASE_ORIGIN}/`,
          "User-Agent": options.userAgent ?? LRCLIB_USER_AGENT,
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        failure ??= new Error(`NetEase answered HTTP ${response.status}`);
        return undefined;
      }
      return await response.json();
    } catch (error: unknown) {
      failure ??= error;
      return undefined;
    }
  };

  const search = await attemptJson(neteaseSearchUrl(query));
  if (controller.signal.aborted) {
    onFirstFailure(failure);
    return [];
  }
  const recording = pickRecording(
    search === undefined ? [] : collectRecordings(search),
    query
  );
  if (recording === null) {
    onFirstFailure(failure);
    return [];
  }
  const lyricPayload = await attemptJson(neteaseLyricUrl(recording.id));
  const lines =
    lyricPayload === undefined ? [] : collectNeteaseLyrics(lyricPayload);
  if (lines.length > 0) {
    return lines;
  }
  onFirstFailure(failure);
  return [];
};

/**
 * Timed lyrics for one track, or `null` when every timed source has none.
 *
 * The config's provider goes first (`auto` means LRCLIB, then the rest). A
 * provider that answers nothing hands the lookup to the next one — a track
 * one source lacks, another may have. The answer names the provider that
 * supplied the lines, which is what the layer's picker displays.
 *
 * Throws only when the FIRST provider failed for a reason that was not "no
 * record" — that failure is worth the component's one log line; later
 * providers' failures are ordinary fallbacks, not news.
 */
export const fetchTimedLyrics = async (
  query: LrclibQuery,
  options: FetchTimedLyricsOptions & { readonly provider?: string }
): Promise<TimedAnswer | null> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    let firstFailure: unknown;
    let seenFirstFailure = false;
    const onFirstFailure = (failure: unknown): void => {
      if (!seenFirstFailure) {
        seenFirstFailure = true;
        firstFailure = failure;
      }
    };

    // Sequential is the point: a provider is asked only when the previous one
    // answered nothing, and an expired deadline must skip the rest — the
    // fallback order cannot be a Promise.all.
    // oxlint-disable no-await-in-loop -- fallback order, one shared deadline.
    for (const provider of providerOrder(
      options.provider ?? "auto",
      options.fallback ?? true
    )) {
      const lines =
        provider === "netease"
          ? await fetchNetease(query, options, controller, onFirstFailure)
          : await fetchLrclib(query, options, controller, onFirstFailure);
      if (lines.length > 0) {
        return { lines, provider };
      }
      if (controller.signal.aborted) {
        break;
      }
    }
    // oxlint-enable no-await-in-loop -- fallback order, one shared deadline.

    if (firstFailure instanceof Error) {
      throw firstFailure;
    }
    if (firstFailure !== undefined) {
      // A provider's own failures are `Error`s; only a caller's custom `fetch`
      // can reject with something else, and that value has no message to
      // inherit.
      throw new Error(
        typeof firstFailure === "string" ? firstFailure : "Lyrics lookup failed"
      );
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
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
