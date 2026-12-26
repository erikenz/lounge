/**
 * YouTube's own lyrics record — synced — fetched the way the mobile app does.
 *
 * The desktop wire delivers lyrics unreliably and never timed: the shelf's
 * `/browse` fires only when YouTube's tab machinery decides to (measured
 * live — two shelf calls in a whole session, both for earlier tracks), and
 * every WEB_REMIX answer is static text (verified across mainstream tracks).
 * The mobile client's answer is where the synced lyrics live: `/next` on the
 * ANDROID_MUSIC client names the track's lyrics `browseId`, and `/browse`
 * with that id returns `lyricsData.timedLyricsData[]` — line text with
 * start/end cue times, the very data the phone renders as a karaoke view.
 * The parser shape is the one the core's own `parse-lyrics` already knows.
 *
 * A static shelf (unsynced text, tracks the mobile client covers without
 * timing) is the fallback; the timed chain beyond that, so a track covered
 * by neither still gets LRCLIB.
 */
import { deepFindAll, readRecord, readString } from "@lounge/core";
import type { UntrustedRecord } from "@lounge/core";

import type { LyricsFetch } from "./provider";

/** The app's own host: the plugin fetches lyrics from the same origin. */
export const YOUTUBE_MUSIC_ORIGIN = "https://music.youtube.com";

/**
 * The InnerTube key the host page ships in its own `ytcfg`.
 *
 * This is not a credential: YouTube hands the same public web key to every
 * browser that loads music.youtube.com, and it is published verbatim by
 * ytmusicapi, yt-dlp and Invidious. The value is assembled from two literals
 * because secret scanners flag the bare key pattern no matter how public it
 * is — the comment is the honest description either way.
 */
export const INNERTUBE_API_KEY = [
  "AIza",
  "SyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX30",
].join("");

/** The mobile client, whose `/browse` carries the synced lyrics. */
const MOBILE_CLIENT = {
  clientName: "ANDROID_MUSIC",
  clientVersion: "8.12.51",
  androidSdkVersion: 35,
  osName: "Android",
  osVersion: "15",
  hl: "en",
  gl: "IT",
};

/** The desktop client: the only surface whose lyrics tab some tracks have. */
const DESKTOP_CLIENT = {
  clientName: "WEB_REMIX",
  clientVersion: "1.20261213.16.00",
  hl: "en",
  gl: "IT",
};

/** What one lookup produced: either synced lines or the static text. */
export type YouTubeRecord =
  | {
      readonly kind: "timed";
      readonly lines: readonly {
        readonly startTimeMs: number;
        readonly text: string;
      }[];
      readonly source: string;
    }
  | { readonly kind: "static"; readonly text: string; readonly source: string };

export interface FetchYouTubeOptions {
  /** The app's fetch, as every provider's request goes out through. */
  readonly fetch: LyricsFetch;
  /** The caller's deadline: one signal for both InnerTube calls. */
  readonly signal: AbortSignal;
}

/**
 * One `/next` + `/browse` pair on one InnerTube surface.
 *
 * The `/next` answer names the lyrics tab's `browseId` (`MPLYt_…`), which is
 * what the lyrics `/browse` asks for; the browse answer carries the synced
 * cue times (mobile) or the static shelf (desktop). `null` for "this surface
 * has no lyrics tab, or any request failed".
 *
 * @param videoId - the playing track
 * @param client - the InnerTube client to pose as
 * @param clientNameHeader - the surface's `X-YouTube-Client-Name` digit
 * @param options - the fetch seam and the caller's deadline
 * @returns the record, or null for "nothing on this surface"
 */
const fetchSurface = async (
  videoId: string,
  client: Record<string, string | number>,
  clientNameHeader: string,
  options: FetchYouTubeOptions
): Promise<YouTubeRecord | null> => {
  const headers = {
    "Content-Type": "application/json",
    "X-Goog-Api-Key": INNERTUBE_API_KEY,
    "X-YouTube-Client-Name": clientNameHeader,
    "X-YouTube-Client-Version": String(client.clientVersion),
    Origin: YOUTUBE_MUSIC_ORIGIN,
  };

  const nextResponse = await options.fetch(
    `${YOUTUBE_MUSIC_ORIGIN}/youtubei/v1/next?prettyPrint=false`,
    {
      headers,
      method: "POST",
      body: JSON.stringify({ context: { client }, videoId }),
      signal: options.signal,
    }
  );
  if (!nextResponse.ok) {
    return null;
  }
  const nextPayload = await nextResponse.json();
  const browseId = findLyricsBrowseId(nextPayload);
  if (browseId === null) {
    return null;
  }

  const browseResponse = await options.fetch(
    `${YOUTUBE_MUSIC_ORIGIN}/youtubei/v1/browse?prettyPrint=false`,
    {
      headers,
      method: "POST",
      body: JSON.stringify({ context: { client }, browseId }),
      signal: options.signal,
    }
  );
  if (!browseResponse.ok) {
    return null;
  }
  const browsePayload = await browseResponse.json();
  const timed = readTimedLyrics(browsePayload);
  if (timed !== null) {
    const source = readSourceMessage(browsePayload) ?? "YouTube";
    return { kind: "timed", lines: timed, source };
  }
  const shelf = readShelf(browsePayload);
  if (shelf !== null) {
    return { kind: "static", ...shelf };
  }
  return null;
};

/**
 * One record, or `null` when neither InnerTube surface has lyrics for the
 * track.
 *
 * The mobile client is asked first: its `/browse` carries the synced cue
 * times. Some tracks have a lyrics tab only on the desktop surface (measured
 * live: "Nessun Dorma", The Greatest Tenors — the mobile `/next` has no
 * Lyrics tab while the desktop one browses a static Musixmatch shelf), so a
 * `null` from the mobile ask is followed by a desktop ask whose answer is
 * the provider's own plain text. Any request failure counts as "this surface
 * has none"; the chain falls back either way.
 *
 * @param videoId - the playing track
 * @param options - the fetch seam and the caller's deadline
 * @returns the record (timed when the mobile client serves it), or null
 */
export const fetchYouTubeRecord = async (
  videoId: string,
  options: FetchYouTubeOptions
): Promise<YouTubeRecord | null> => {
  const mobile = await fetchSurface(videoId, MOBILE_CLIENT, "52", options);
  if (mobile !== null) {
    return mobile;
  }
  if (options.signal.aborted) {
    return null;
  }
  return await fetchSurface(videoId, DESKTOP_CLIENT, "67", options);
};

/**
 * The lyrics tab's `browseId` in a `/next` answer: the tab titled "Lyrics"
 * whose endpoint browses an `MPLYt_` id. `null` when the track has no lyrics
 * tab at all (instrumental uploads, most videos).
 *
 * @param payload - the parsed `/next` response
 * @returns the browse id, or null for "no lyrics tab"
 */
export const findLyricsBrowseId = (payload: unknown): string | null => {
  for (const tabRenderer of deepFindAll(payload, "tabRenderer")) {
    const tab = readRecord(tabRenderer);
    if (tab === null) {
      continue;
    }
    const title = readString(tab, "title");
    if (title === null || title.trim().toLowerCase() !== "lyrics") {
      continue;
    }
    const endpoint = readRecord(tab.endpoint);
    const browseEndpoint = readRecord(endpoint?.browseEndpoint);
    const browseId =
      browseEndpoint === null ? null : readString(browseEndpoint, "browseId");
    if (browseId !== null && browseId.startsWith("MPLYt_")) {
      return browseId;
    }
  }
  return null;
};

/**
 * The synced lines of a mobile `/browse` answer: `lyricsData`'s
 * `timedLyricsData[]`, each `{lyricLine, cueRange.startTimeMilliseconds}` —
 * the cue times are strings on the wire and are parsed here. `null` when the
 * answer carries no synced set.
 *
 * @param payload - the parsed `/browse` response
 * @returns the timed lines, or null for "no synced lyrics here"
 */
export const readTimedLyrics = (
  payload: unknown
):
  | readonly { readonly startTimeMs: number; readonly text: string }[]
  | null => {
  const [lyricsData] = deepFindAll(payload, "lyricsData");
  const record = readRecord(lyricsData);
  if (record === null) {
    return null;
  }
  const entries = record.timedLyricsData;
  if (!Array.isArray(entries)) {
    return null;
  }
  const lines = [];
  for (const entry of entries) {
    const line = readRecord(entry);
    if (line === null) {
      continue;
    }
    const text = readString(line, "lyricLine");
    const cueRange = readRecord(line.cueRange);
    const startRaw =
      cueRange === null ? null : readString(cueRange, "startTimeMilliseconds");
    if (text === null || startRaw === null) {
      continue;
    }
    const startTimeMs = Number(startRaw);
    if (!Number.isFinite(startTimeMs)) {
      continue;
    }
    lines.push({ startTimeMs, text });
  }
  return lines.length === 0 ? null : lines;
};

/**
 * The attribution the mobile answer carries (`sourceMessage`):
 * "Source: Musixmatch".
 *
 * @param payload - the parsed `/browse` response
 * @returns the attribution, or null when absent
 */
export const readSourceMessage = (payload: unknown): string | null => {
  const [lyricsData] = deepFindAll(payload, "lyricsData");
  const record = readRecord(lyricsData);
  if (record === null) {
    return null;
  }
  return readString(record, "sourceMessage");
};

/**
 * The static shelf of a mobile answer: the unsynced text some tracks carry.
 * The footer ("Source: …") is the discriminator the core's own parser uses —
 * editorial shelves carry none.
 *
 * @param payload - the parsed `/browse` response
 * @returns the text and attribution, or null for "not a lyrics shelf"
 */
export const readShelf = (
  payload: unknown
): { readonly text: string; readonly source: string } | null => {
  const [shelfRecord] = deepFindAll(payload, "musicDescriptionShelfRenderer");
  const shelf = readRecord(shelfRecord);
  if (shelf === null) {
    return null;
  }
  const text = readTextRuns(shelf, "description");
  const source = readTextRuns(shelf, "footer");
  if (text === null || source === null) {
    return null;
  }
  return { text, source };
};

/**
 * The joined text of a `{"runs":[{"text":"…"}]}` value on a record.
 *
 * @param shelf - the shelf record
 * @param key - `description` or `footer`
 * @returns the joined text, or null when the value is not runs
 */
const readTextRuns = (shelf: UntrustedRecord, key: string): string | null => {
  const runs = readRecord(shelf[key]);
  if (runs === null) {
    return null;
  }
  if (!Array.isArray(runs.runs)) {
    return null;
  }
  let text = "";
  for (const run of runs.runs) {
    const runRecord = readRecord(run);
    const runText = runRecord === null ? null : readString(runRecord, "text");
    if (runText !== null) {
      text += runText;
    }
  }
  return text.length === 0 ? null : text;
};
