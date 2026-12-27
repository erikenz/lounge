/** Pure parsing for the external stats sources. */
import type { JsonValue } from "@lounge/store";

type RawNode = JsonValue | undefined;
type RawRecord = Readonly<Record<string, RawNode>>;

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const child = (value: unknown, key: string): RawNode =>
  isRecord(value) ? value[key] : undefined;

const firstOfKey = (input: unknown, key: string): RawNode => {
  const queue: unknown[] = [input];
  while (queue.length > 0) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      for (const entry of node) {
        queue.push(entry);
      }
      continue;
    }
    if (!isRecord(node)) {
      continue;
    }
    if (key in node) {
      return node[key];
    }
    for (const value of Object.values(node)) {
      queue.push(value);
    }
  }
  return undefined;
};

/** A count that may arrive as a number or a formatted string; `null` if unusable. */
export const parseCount = (value: unknown): number | null => {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") {
    return null;
  }
  const digits = value.replaceAll(/[^\d]/gu, "");
  if (digits === "") {
    return null;
  }
  const parsed = Math.trunc(Number(digits));
  return Number.isFinite(parsed) ? parsed : null;
};

export interface YouTubeTrackStats {
  readonly viewCount: number | null;
}

/** Reads videoDetails.viewCount from a `/player` response. */
export const parseYouTubeStats = (data: unknown): YouTubeTrackStats => {
  const details = firstOfKey(data, "videoDetails");
  return { viewCount: parseCount(child(details, "viewCount")) };
};

export interface LastFmStats {
  readonly listeners: number | null;
  readonly playcount: number | null;
  readonly tags: readonly string[];
  readonly error?: string;
}

/** Reads the genre tags and global counters from `track.getInfo`. */
export const parseLastFmStats = (data: unknown): LastFmStats => {
  const error = child(data, "error");
  if (typeof error === "number" || typeof error === "string") {
    const message = child(data, "message");
    return {
      error: typeof message === "string" ? message : `Last.fm error ${error}`,
      listeners: null,
      playcount: null,
      tags: [],
    };
  }
  const track = child(data, "track");
  const tags: string[] = [];
  const topTags = child(child(track, "toptags"), "tag");
  for (const tag of Array.isArray(topTags) ? topTags : []) {
    const name = child(tag, "name");
    if (typeof name === "string" && name !== "") {
      tags.push(name);
    }
  }
  return {
    listeners: parseCount(child(track, "listeners")),
    playcount: parseCount(child(track, "playcount")),
    tags,
  };
};

export const lastFmUrl = (
  apiKey: string,
  artist: string,
  track: string
): string => {
  const params = new URLSearchParams({
    api_key: apiKey,
    artist,
    autocorrect: "1",
    format: "json",
    method: "track.getInfo",
    track,
  });
  return `https://ws.audioscrobbler.com/2.0/?${params.toString()}`;
};

const NOISE_TAGS = new Set([
  "favorite",
  "favorites",
  "favourite",
  "favourites",
  "owned",
  "seen live",
  "want",
  "wishlist",
]);

const dedupeNames = (names: readonly string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const key = name.toLowerCase();
    if (name === "" || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(name);
  }
  return result;
};

/** Merges subgenre lists, preferring the source order, capped for the overlay. */
export const mergeSubgenres = (
  ...sources: readonly (readonly string[])[]
): readonly string[] => dedupeNames(sources.flat()).slice(0, 8);

const escapeLucenePhrase = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

/** MusicBrainz recording search by artist and title. */
export const musicBrainzSearchUrl = (artist: string, track: string): string => {
  const params = new URLSearchParams({
    fmt: "json",
    limit: "3",
    query: `recording:"${escapeLucenePhrase(track)}" AND artist:"${escapeLucenePhrase(artist)}"`,
  });
  return `https://musicbrainz.org/ws/2/recording/?${params.toString()}`;
};

/** MusicBrainz recording lookup, including community tags and curated genres. */
export const musicBrainzLookupUrl = (recordingId: string): string => {
  const params = new URLSearchParams({
    fmt: "json",
    inc: "genres+tags",
  });
  return `https://musicbrainz.org/ws/2/recording/${encodeURIComponent(recordingId)}?${params.toString()}`;
};

const NOISY_VERSION =
  /karaoke|megamix|dj[- ]?mix|tribute|cover|instrumental|demo|\blive\b/iu;

const recordingYear = (recording: unknown): number | null => {
  const releases = child(recording, "releases");
  if (!Array.isArray(releases)) {
    return null;
  }
  let earliest: number | null = null;
  for (const release of releases) {
    const date = child(release, "date");
    if (typeof date !== "string" || !/^\d{4}/u.test(date)) {
      continue;
    }
    const year = Number(date.slice(0, 4));
    if (Number.isInteger(year) && (earliest === null || year < earliest)) {
      earliest = year;
    }
  }
  return earliest;
};

/**
 * Picks candidate recording ids matching title and artist, in priority order.
 * The search endpoint fuzzy-matches and often puts karaoke, DJ-mix or megamix
 * entries first, so noisy disambiguations are pushed down and the earliest
 * release year (the original studio recording) wins among equals.
 */
export const parseMusicBrainzRecordingIds = (
  data: unknown,
  title: string,
  artist: string
): readonly string[] => {
  const wantedTitle = normalizeForMatch(title);
  const wantedArtist = normalizeForMatch(artist);
  if (wantedTitle === "" || wantedArtist === "") {
    return [];
  }
  const recordings = child(data, "recordings");
  if (!Array.isArray(recordings)) {
    return [];
  }
  const matching: {
    readonly year: number | null;
    readonly id: string;
    readonly noisy: boolean;
    readonly order: number;
  }[] = [];
  for (const [order, recording] of recordings.entries()) {
    const id = child(recording, "id");
    const recordingTitle = child(recording, "title");
    if (typeof id !== "string" || typeof recordingTitle !== "string") {
      continue;
    }
    const credits = child(recording, "artist-credit");
    const creditNames: string[] = [];
    if (Array.isArray(credits)) {
      for (const credit of credits) {
        const name = child(credit, "name");
        if (typeof name === "string" && name !== "") {
          creditNames.push(name);
        }
      }
    }
    const recordingArtist = normalizeForMatch(creditNames.join(" "));
    if (recordingArtist === "") {
      continue;
    }
    const resultTitle = normalizeForMatch(recordingTitle);
    const titleMatches =
      resultTitle === wantedTitle ||
      resultTitle.includes(wantedTitle) ||
      wantedTitle.includes(resultTitle);
    const artistMatches =
      recordingArtist === wantedArtist ||
      recordingArtist.includes(wantedArtist) ||
      wantedArtist.includes(recordingArtist);
    if (!titleMatches || !artistMatches) {
      continue;
    }
    const disambiguation = child(recording, "disambiguation");
    const noisy =
      typeof disambiguation === "string" && NOISY_VERSION.test(disambiguation);
    matching.push({
      id,
      noisy,
      order,
      year: recordingYear(recording),
    });
  }
  const usable = matching.some((candidate) => !candidate.noisy)
    ? matching.filter((candidate) => !candidate.noisy)
    : matching;
  usable.sort(
    (left, right) =>
      (left.year ?? Number.POSITIVE_INFINITY) -
        (right.year ?? Number.POSITIVE_INFINITY) || left.order - right.order
  );
  return usable.map((candidate) => candidate.id);
};

/** Reads MusicBrainz genres and popular tags as subgenre candidates. */
export const parseMusicBrainzSubgenres = (data: unknown): readonly string[] => {
  const names: string[] = [];
  const genres = child(data, "genres");
  if (Array.isArray(genres)) {
    for (const genre of genres) {
      const name = child(genre, "name");
      if (typeof name === "string") {
        names.push(name);
      }
    }
  }
  const tags = child(data, "tags");
  const rankedTags: { readonly count: number; readonly name: string }[] = [];
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      const name = child(tag, "name");
      if (
        typeof name !== "string" ||
        NOISE_TAGS.has(name.trim().toLowerCase())
      ) {
        continue;
      }
      rankedTags.push({
        count: parseCount(child(tag, "count")) ?? 0,
        name,
      });
    }
  }
  rankedTags.sort((left, right) => right.count - left.count);
  for (const tag of rankedTags) {
    names.push(tag.name);
  }
  return dedupeNames(names).slice(0, 8);
};

/** Discogs release search by artist and track, for the detailed styles list. */
export const discogsSearchUrl = (artist: string, track: string): string => {
  const params = new URLSearchParams({
    artist,
    per_page: "5",
    track,
    type: "release",
  });
  return `https://api.discogs.com/database/search?${params.toString()}`;
};

/** Reads the first matching release's Discogs style list (subgenres). */
export const parseDiscogsStyles = (data: unknown): readonly string[] => {
  const results = child(data, "results");
  if (!Array.isArray(results)) {
    return [];
  }
  for (const result of results) {
    const styles = child(result, "style");
    if (!Array.isArray(styles)) {
      continue;
    }
    const names: string[] = [];
    for (const style of styles) {
      if (typeof style === "string") {
        names.push(style);
      }
    }
    const unique = dedupeNames(names);
    if (unique.length > 0) {
      return unique;
    }
  }
  return [];
};

/** English Wikipedia search for a song article. */
export const wikipediaSearchUrl = (artist: string, track: string): string => {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    list: "search",
    srlimit: "3",
    srsearch: `${track} ${artist} song`,
  });
  return `https://en.wikipedia.org/w/api.php?${params.toString()}`;
};

/** English Wikipedia wikitext parse of one article's lead section. */
export const wikipediaParseUrl = (pageTitle: string): string => {
  const params = new URLSearchParams({
    action: "parse",
    format: "json",
    page: pageTitle,
    prop: "wikitext",
    section: "0",
  });
  return `https://en.wikipedia.org/w/api.php?${params.toString()}`;
};

/** Picks the song article whose title and snippet match title and artist. */
export const parseWikipediaPageTitle = (
  data: unknown,
  title: string,
  artist: string
): string | null => {
  const search = child(child(data, "query"), "search");
  if (!Array.isArray(search)) {
    return null;
  }
  const wantedTitle = normalizeForMatch(title);
  if (wantedTitle === "") {
    return null;
  }
  const artistText = artist.trim();
  const wantedArtist = normalizeForMatch(artistText);
  const artistParts = artistText
    .split(/\s*(?:feat\.?|ft\.?|featuring|with|&|,|\/)\s*/iu)
    .map(normalizeForMatch)
    .filter((part) => part.length >= 2);
  for (const result of search) {
    const pageTitle = child(result, "title");
    if (typeof pageTitle !== "string") {
      continue;
    }
    const normalizedPage = normalizeForMatch(pageTitle);
    if (!normalizedPage.includes(wantedTitle)) {
      continue;
    }
    const snippet = child(result, "snippet");
    const snippetText =
      typeof snippet === "string" ? snippet.replaceAll(/<[^>]+>/gu, " ") : "";
    const haystack = normalizeForMatch(`${pageTitle} ${snippetText}`);
    if (
      (wantedArtist !== "" && haystack.includes(wantedArtist)) ||
      artistParts.some((part) => haystack.includes(part))
    ) {
      return pageTitle;
    }
  }
  return null;
};

const WIKIPEDIA_LIST_TEMPLATES =
  /\{\{\s*(?:hlist|flatlist|ubl|unbulleted list|plainlist|plain list|bullet list|div col)\s*\|/giu;

const extractWikiLinks = (text: string): string => {
  let output = "";
  let index = 0;
  while (index < text.length) {
    const start = text.indexOf("[[", index);
    if (start === -1) {
      output += text.slice(index);
      break;
    }
    const end = text.indexOf("]]", start + 2);
    if (end === -1) {
      output += text.slice(index);
      break;
    }
    output += text.slice(index, start);
    const inner = text.slice(start + 2, end);
    const pipe = inner.indexOf("|");
    output += pipe === -1 ? inner : inner.slice(pipe + 1);
    index = end + 2;
  }
  return output;
};

const WIKIPEDIA_GENRE_NOISE = new Set([
  "br",
  "bullet list",
  "div col",
  "flatlist",
  "hlist",
  "nbsp",
  "plain list",
  "plainlist",
  "ref",
  "small",
  "ubl",
  "unbulleted list",
]);

/** Extracts the infobox `genre` field values from a Wikipedia wikitext parse. */
export const parseWikipediaGenres = (data: unknown): readonly string[] => {
  const wikitext = child(child(child(data, "parse"), "wikitext"), "*");
  if (typeof wikitext !== "string") {
    return [];
  }
  const lines = wikitext.split(/\r?\n/u);
  const start = lines.findIndex((line) => /^\s*\|\s*genre\s*=/iu.test(line));
  if (start === -1) {
    return [];
  }
  let value = "";
  let depth = 0;
  for (let index = start; index < lines.length; index += 1) {
    const original = lines[index] ?? "";
    if (index > start && depth <= 0) {
      const trimmed = original.trim();
      if (/^\|\s*[^|=\n]+\s*=/u.test(original) || trimmed === "}}") {
        break;
      }
    }
    const line =
      index === start
        ? original.replace(/^\s*\|\s*genre\s*=\s*/iu, "")
        : original;
    value += `${index === start ? "" : "\n"}${line}`;
    for (let position = 0; position < line.length - 1; position += 1) {
      const pair = line.slice(position, position + 2);
      if (pair === "{{") {
        depth += 1;
        position += 1;
      } else if (pair === "}}") {
        depth -= 1;
        position += 1;
      }
    }
  }
  let text = value
    .replaceAll(/<!--[\s\S]*?-->/gu, " ")
    .replaceAll(/<ref[^>]*>[\s\S]*?<\/ref>/giu, " ")
    .replaceAll(/<ref[^>]*\/>/giu, " ");
  text = extractWikiLinks(text);
  text = text
    .replaceAll(/<br\s*\/?>/giu, "\n")
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(WIKIPEDIA_LIST_TEMPLATES, " ")
    .replaceAll(/\{\{|\}\}/gu, "\n")
    .replaceAll(/[|*]/gu, "\n")
    .replaceAll(/''+/gu, "")
    .replaceAll(/&nbsp;|&amp;/giu, " ");
  const names: string[] = [];
  for (const part of text.split(/\n+/u)) {
    const name = part
      .replace(/^\s*(?:\d+\s*=)?\s*/u, "")
      .replace(/^[*•·\s-]+/u, "")
      .replace(/[\s,;:.]+$/u, "")
      .replaceAll(/\s+/gu, " ")
      .trim();
    if (
      name === "" ||
      WIKIPEDIA_GENRE_NOISE.has(name.toLowerCase()) ||
      !/\p{L}/u.test(name)
    ) {
      continue;
    }
    names.push(name);
  }
  return dedupeNames(names).slice(0, 8);
};

/** Formats a count with dot thousands separators ("109.101.474"). */
export const formatStatNumber = (value: number): string =>
  String(value).replaceAll(/\B(?=(?:\d{3})+(?!\d))/gu, ".");

/** Keyless iTunes Search API lookup for a track's primary genre. */
export const itunesSearchUrl = (artist: string, track: string): string => {
  const params = new URLSearchParams({
    entity: "song",
    limit: "5",
    media: "music",
    term: `${artist} ${track}`,
  });
  return `https://itunes.apple.com/search?${params.toString()}`;
};

const normalizeForMatch = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * Picks the primaryGenreName of the result that actually matches the track.
 * iTunes fuzzy-matches anything, so a result is trusted only when both the
 * track and artist names overlap the query.
 */
export const parseItunesGenre = (
  data: unknown,
  title: string,
  artist: string
): string | null => {
  const wantedTitle = normalizeForMatch(title);
  const wantedArtist = normalizeForMatch(artist);
  if (wantedTitle === "" || wantedArtist === "") {
    return null;
  }
  const results = child(data, "results");
  if (!Array.isArray(results)) {
    return null;
  }
  for (const result of results) {
    const trackName = child(result, "trackName");
    const artistName = child(result, "artistName");
    const genre = child(result, "primaryGenreName");
    if (
      typeof trackName !== "string" ||
      typeof artistName !== "string" ||
      typeof genre !== "string" ||
      genre === ""
    ) {
      continue;
    }
    const resultTitle = normalizeForMatch(trackName);
    const resultArtist = normalizeForMatch(artistName);
    const trackMatches =
      resultTitle === wantedTitle ||
      resultTitle.includes(wantedTitle) ||
      wantedTitle.includes(resultTitle);
    const artistMatches =
      resultArtist === wantedArtist ||
      resultArtist.includes(wantedArtist) ||
      wantedArtist.includes(resultArtist);
    if (trackMatches && artistMatches) {
      return genre;
    }
  }
  return null;
};
