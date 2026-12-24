/**
 * The NetEase lyrics source: search, pick a recording, take its timed LRC.
 *
 * The app's own `fetch` reaches `music.163.com` like any browser client — no
 * account, no token, no signed request. Two calls per track: a search that
 * answers recordings (`type=1`), then the lyric endpoint for the one recording
 * this source picked. The LRC body is the same `[mm:ss.xx]` format LRCLIB
 * serves, so {@link parseLrc} parses both — one parser, two sources.
 *
 * Both calls are plain data over one origin the plugin owns the decision to
 * reach (see the README's privacy note): the track's artist and title go out,
 * never lyric text or anything about the user.
 */
import { parseLrc } from "./lrclib";
import type { LrclibQuery, TimedLine } from "./lrclib";

/** The search and lyric endpoints of NetEase's public web API. */
export const NETEASE_ORIGIN = "https://music.163.com";

/** How far a recording may sit from the track's duration and still win. */
const DURATION_TOLERANCE_MS = 3000;

/**
 * The search URL for one track: NetEase's web search, recordings only.
 *
 * The plain-JSON web endpoint (`/api/search/get`) answers without cookies or
 * signing; the newer `/weapi` requires encryption nobody needs here.
 */
export const neteaseSearchUrl = (query: LrclibQuery): string =>
  `${NETEASE_ORIGIN}/api/search/get?s=${encodeURIComponent(
    `${query.artist} ${query.title}`
  )}&type=1&limit=10`;

/**
 * The lyric URL for one recording id: timed lyrics (`lv=-1`), the
 * karaoke-timed variant (`kv=-1`) and the translation (`tv=-1`) in one answer.
 */
export const neteaseLyricUrl = (recordingId: number): string =>
  `${NETEASE_ORIGIN}/api/song/lyric?id=${recordingId}&lv=-1&kv=-1&tv=-1`;

/**
 * One search hit, as the recordings answer carries it.
 *
 * `duration` is milliseconds and 0 when the answer omits it — a hit without a
 * duration can still win when it is the only candidate, but never beats a
 * duration-matched one.
 */
export interface NeteaseRecording {
  readonly duration: number;
  readonly id: number;
  readonly name: string;
}

/**
 * The recordings of a search answer, or `[]` when the shape is not one.
 *
 * Best-effort by design: the endpoint is unofficial, and an unexpected payload
 * is "nothing here" rather than a crash the caller must survive.
 */
export const collectRecordings = (
  payload: unknown
): readonly NeteaseRecording[] => {
  if (typeof payload !== "object" || payload === null) {
    return [];
  }
  const { result } = payload as { result?: unknown };
  if (typeof result !== "object" || result === null) {
    return [];
  }
  const { songs } = result as { songs?: unknown };
  if (!Array.isArray(songs)) {
    return [];
  }
  const recordings: NeteaseRecording[] = [];
  for (const song of songs) {
    if (typeof song !== "object" || song === null) {
      continue;
    }
    const { id, name, duration } = song as {
      duration?: unknown;
      id?: unknown;
      name?: unknown;
    };
    if (typeof id !== "number" || typeof name !== "string") {
      continue;
    }
    recordings.push({
      duration: typeof duration === "number" ? duration : 0,
      id,
      name,
    });
  }
  return recordings;
};

/**
 * Folds a title to the form NetEase matches on.
 *
 * Recordings spell titles loosely: `L'italiano` arrives as `L' Italiano`,
 * ` Dont` as `Don't`. Lowercasing plus folding every apostrophe-like mark to
 * one character and dropping whitespace keeps those spellings matching while
 * still telling different songs apart.
 */
export const foldTitle = (title: string): string =>
  title
    .trim()
    .toLowerCase()
    .replaceAll(/[\u2018\u2019\u02BC`\u00B4']/gu, "'")
    .replaceAll(/\s+/gu, "");

/**
 * Whether one search hit plausibly IS the track.
 *
 * The search is a plain text match, so its first hit can be a cover, a live
 * take or a different song that shares words. The recording's own name must
 * carry the track title — folded on both sides, so spacing and apostrophe
 * spellings do not reject a real match; the artist is in the search terms
 * already, so matching it again would mostly re-read the query.
 */
export const recordingMatches = (
  recording: NeteaseRecording,
  title: string
): boolean => {
  const needle = foldTitle(title);
  if (needle === "") {
    return false;
  }
  return foldTitle(recording.name).includes(needle);
};

/**
 * The recording to fetch lyrics for, or `null` when none fits.
 *
 * The track's duration is the tiebreaker: among the plausible hits, the one
 * closest to it wins, and a hit further than {@link DURATION_TOLERANCE_MS} off
 * only wins when nothing closer exists — a wrong recording's lyrics are worse
 * than none. With no duration to compare against, the first plausible hit
 * wins, as it does everywhere a query carries `0`.
 */
export const pickRecording = (
  recordings: readonly NeteaseRecording[],
  query: LrclibQuery
): NeteaseRecording | null => {
  const plausible = recordings.filter((recording) =>
    recordingMatches(recording, query.title)
  );
  if (plausible.length === 0) {
    return null;
  }
  const durationMs = query.durationSeconds * 1000;
  if (durationMs <= 0) {
    return plausible[0] ?? null;
  }
  let best: NeteaseRecording | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const recording of plausible) {
    if (recording.duration <= 0) {
      continue;
    }
    const distance = Math.abs(recording.duration - durationMs);
    if (distance < bestDistance) {
      best = recording;
      bestDistance = distance;
    }
  }
  if (best !== null && bestDistance <= DURATION_TOLERANCE_MS) {
    return best;
  }
  // Nothing within tolerance: a duration-less first hit is still better than
  // a wrong-timed one, so keep the closest plausible recording only when it
  // was the ONLY plausible one — two far-off candidates are two guesses.
  return plausible.length === 1 ? (best ?? plausible[0] ?? null) : null;
};

/**
 * The timed lyrics of a NetEase lyric answer, or `[]` when there is none.
 *
 * The answer carries `lrc.lyric` (timed), `klyric`/`tlyric` variants; only the
 * timed body is read. NetEase prepends songwriter/producer credits as synced
 * lines for many recordings — real lines for the listener's highlight, so they
 * stay: removing them needs a judgement of what a "credit" is, and a wrong
 * drop loses lyrics.
 */
export const collectNeteaseLyrics = (
  payload: unknown
): readonly TimedLine[] => {
  if (typeof payload !== "object" || payload === null) {
    return [];
  }
  const { lrc } = payload as { lrc?: unknown };
  if (typeof lrc !== "object" || lrc === null) {
    return [];
  }
  const { lyric } = lrc as { lyric?: unknown };
  if (typeof lyric !== "string") {
    return [];
  }
  return parseLrc(lyric);
};
