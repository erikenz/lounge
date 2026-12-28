/**
 * Playlist import: reads a public or signed-in YouTube / YouTube Music playlist
 * through InnerTube and turns it into room-queue entries.
 *
 * The parser reads only the playlist list/shelf host so continuation pages stay
 * on the playlist instead of wandering into suggested tracks.
 */
import { parseClockDuration } from "@lounge/core";
import { createInnerTubeSession } from "@lounge/innertube";
import type { JsonValue } from "@lounge/store";

import { MAX_QUEUE_ITEMS } from "./protocol";

export interface PlaylistEntry {
  readonly author: string;
  readonly durationSeconds: number;
  readonly title: string;
  readonly videoId: string;
}

type RawNode = JsonValue | undefined;
type RawRecord = Readonly<Record<string, RawNode>>;

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const child = (value: unknown, key: string): RawNode =>
  isRecord(value) ? value[key] : undefined;

const children = (value: unknown, key: string): unknown[] => {
  const found = child(value, key);
  return Array.isArray(found) ? found : [];
};

const textOf = (input: unknown): string | undefined => {
  if (typeof input === "string") {
    return input;
  }
  if (Array.isArray(input)) {
    const parts = input
      .map((entry) => textOf(entry))
      .filter(
        (part): part is string => typeof part === "string" && part !== ""
      );
    return parts.length > 0 ? parts.join("") : undefined;
  }
  if (!isRecord(input)) {
    return undefined;
  }
  for (const key of ["simpleText", "content", "text", "label"]) {
    const value = child(input, key);
    const text = textOf(value);
    if (text !== undefined && text !== "") {
      return text;
    }
  }
  const runs = child(input, "runs");
  if (Array.isArray(runs)) {
    const joined = runs
      .map((run) => textOf(child(run, "text")) ?? textOf(run))
      .filter((part): part is string => typeof part === "string")
      .join("");
    return joined.length > 0 ? joined : undefined;
  }
  return undefined;
};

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

const watchVideoId = (node: unknown): string | undefined => {
  const watch = firstOfKey(node, "watchEndpoint");
  const value = child(watch, "videoId");
  return typeof value === "string" && value !== "" ? value : undefined;
};

const durationFromText = (text: string | undefined): number =>
  text === undefined ? 0 : (parseClockDuration(text) ?? 0);

const parsePlaylistVideo = (renderer: unknown): PlaylistEntry | undefined => {
  const videoId = child(renderer, "videoId");
  if (typeof videoId !== "string" || videoId === "") {
    return undefined;
  }
  return {
    author:
      textOf(child(renderer, "shortBylineText")) ??
      textOf(child(renderer, "longBylineText")) ??
      "",
    durationSeconds: durationFromText(textOf(child(renderer, "lengthText"))),
    title: textOf(child(renderer, "title")) ?? "",
    videoId,
  };
};

const CLOCK_TEXT = /^\d{1,2}:\d{2}(?::\d{2})?$/u;

const lockupDuration = (renderer: unknown): number => {
  const thumbnail = child(
    child(renderer, "contentImage"),
    "thumbnailViewModel"
  );
  for (const overlay of children(thumbnail, "overlays")) {
    const bottom = child(overlay, "thumbnailBottomOverlayViewModel");
    for (const badge of children(bottom, "badges")) {
      const viewModel = child(badge, "thumbnailBadgeViewModel");
      const text = textOf(child(viewModel, "text"));
      if (text !== undefined && CLOCK_TEXT.test(text)) {
        return durationFromText(text);
      }
    }
  }
  return 0;
};

/**
 * Newer YouTube web playlists return `lockupViewModel` rows instead of
 * `playlistVideoRenderer`. The title, byline and clock badge live under the
 * metadata/thumbnail view-model tree; continuation is a sibling item.
 */
const parseLockupVideo = (renderer: unknown): PlaylistEntry | undefined => {
  const contentType = child(renderer, "contentType");
  if (
    typeof contentType === "string" &&
    contentType !== "LOCKUP_CONTENT_TYPE_VIDEO"
  ) {
    return undefined;
  }
  const videoId = child(renderer, "contentId");
  if (typeof videoId !== "string" || videoId === "") {
    return undefined;
  }
  const lockupMetadata = child(
    child(renderer, "metadata"),
    "lockupMetadataViewModel"
  );
  const title = textOf(child(lockupMetadata, "title")) ?? "";
  const rows = firstOfKey(lockupMetadata, "metadataRows");
  const firstRow = Array.isArray(rows) ? rows[0] : undefined;
  const [firstPart] = children(firstRow, "metadataParts");
  const author = textOf(child(firstPart, "text")) ?? "";
  return {
    author,
    durationSeconds: lockupDuration(renderer),
    title,
    videoId,
  };
};

const parseMusicItem = (renderer: unknown): PlaylistEntry | undefined => {
  const playlistItemData = child(renderer, "playlistItemData");
  const dataVideoId = child(playlistItemData, "videoId");
  const videoId =
    typeof dataVideoId === "string" && dataVideoId !== ""
      ? dataVideoId
      : watchVideoId(renderer);
  if (videoId === undefined || videoId === "") {
    return undefined;
  }
  const flex = children(renderer, "flexColumns");
  const columnText = (index: number): string | undefined => {
    const column = flex[index];
    const rendererNode = child(
      column,
      "musicResponsiveListItemFlexColumnRenderer"
    );
    return textOf(child(rendererNode, "text"));
  };
  const fixed = children(renderer, "fixedColumns");
  const fixedText = (index: number): string | undefined => {
    const column = fixed[index];
    const rendererNode = child(
      column,
      "musicResponsiveListItemFixedColumnRenderer"
    );
    return textOf(child(rendererNode, "text"));
  };
  return {
    author: columnText(1) ?? "",
    durationSeconds: durationFromText(fixedText(0)),
    title: columnText(0) ?? "",
    videoId,
  };
};

const continuationTokenFrom = (node: unknown): string | undefined => {
  const queue: unknown[] = [node];
  while (queue.length > 0) {
    const current = queue.shift();
    if (Array.isArray(current)) {
      for (const entry of current) {
        queue.push(entry);
      }
      continue;
    }
    if (!isRecord(current)) {
      continue;
    }
    const token = child(current, "token");
    if (typeof token === "string" && token !== "") {
      return token;
    }
    for (const value of Object.values(current)) {
      if (isRecord(value) || Array.isArray(value)) {
        queue.push(value);
      }
    }
  }
  return undefined;
};

const findPlaylistHost = (
  data: unknown
):
  | {
      readonly contents: readonly unknown[];
      readonly node: unknown;
    }
  | undefined => {
  const playlistList = firstOfKey(data, "playlistVideoListRenderer");
  if (isRecord(playlistList) && Array.isArray(playlistList.contents)) {
    return { contents: playlistList.contents, node: playlistList };
  }
  const musicShelf = firstOfKey(data, "musicPlaylistShelfRenderer");
  if (isRecord(musicShelf) && Array.isArray(musicShelf.contents)) {
    return { contents: musicShelf.contents, node: musicShelf };
  }
  const append = firstOfKey(data, "appendContinuationItemsAction");
  if (isRecord(append) && Array.isArray(append.continuationItems)) {
    return { contents: append.continuationItems, node: append };
  }
  const itemSection = firstOfKey(data, "itemSectionRenderer");
  if (
    isRecord(itemSection) &&
    Array.isArray(itemSection.contents) &&
    itemSection.contents.some(
      (entry) =>
        isRecord(entry) &&
        ("lockupViewModel" in entry || "continuationItemViewModel" in entry)
    )
  ) {
    return { contents: itemSection.contents, node: itemSection };
  }
  const continuation = firstOfKey(data, "continuationContents");
  if (isRecord(continuation)) {
    for (const key of [
      "playlistVideoListContinuation",
      "musicPlaylistShelfContinuation",
    ]) {
      const node = child(continuation, key);
      if (isRecord(node) && Array.isArray(node.contents)) {
        return { contents: node.contents, node };
      }
    }
  }
  return undefined;
};

const hostContinuation = (host: {
  readonly contents: readonly unknown[];
  readonly node: unknown;
}): string | undefined => {
  for (const entry of host.contents) {
    if (!isRecord(entry)) {
      continue;
    }
    if ("continuationItemRenderer" in entry) {
      const token = continuationTokenFrom(entry.continuationItemRenderer);
      if (token !== undefined) {
        return token;
      }
    }
    if ("continuationItemViewModel" in entry) {
      const token = continuationTokenFrom(entry.continuationItemViewModel);
      if (token !== undefined) {
        return token;
      }
    }
  }
  return continuationTokenFrom(host.node);
};

export interface ParsedPlaylistPage {
  readonly continuation?: string;
  readonly entries: readonly PlaylistEntry[];
}

export const parsePlaylistPage = (data: unknown): ParsedPlaylistPage => {
  const host = findPlaylistHost(data);
  const entries: PlaylistEntry[] = [];
  const collect = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const entry of node) {
        collect(entry);
      }
      return;
    }
    if (!isRecord(node)) {
      return;
    }
    if ("playlistVideoRenderer" in node) {
      const entry = parsePlaylistVideo(node.playlistVideoRenderer);
      if (entry !== undefined) {
        entries.push(entry);
      }
      return;
    }
    if ("musicResponsiveListItemRenderer" in node) {
      const entry = parseMusicItem(node.musicResponsiveListItemRenderer);
      if (entry !== undefined) {
        entries.push(entry);
      }
      return;
    }
    if ("lockupViewModel" in node) {
      const entry = parseLockupVideo(node.lockupViewModel);
      if (entry !== undefined) {
        entries.push(entry);
      }
      return;
    }
    if (
      "continuationItemRenderer" in node ||
      "continuationItemViewModel" in node
    ) {
      return;
    }
    for (const value of Object.values(node)) {
      collect(value);
    }
  };
  if (host === undefined) {
    collect(data);
    return { entries };
  }
  for (const entry of host.contents) {
    if (isRecord(entry)) {
      if ("playlistVideoRenderer" in entry) {
        const item = parsePlaylistVideo(entry.playlistVideoRenderer);
        if (item !== undefined) {
          entries.push(item);
        }
      } else if ("musicResponsiveListItemRenderer" in entry) {
        const item = parseMusicItem(entry.musicResponsiveListItemRenderer);
        if (item !== undefined) {
          entries.push(item);
        }
      } else if ("lockupViewModel" in entry) {
        const item = parseLockupVideo(entry.lockupViewModel);
        if (item !== undefined) {
          entries.push(item);
        }
      }
    }
  }
  const continuation = hostContinuation(host);
  return continuation === undefined ? { entries } : { continuation, entries };
};

const PLAYLIST_ID_PATTERN = /^[A-Za-z0-9_-]{10,}$/u;

/** Extracts a playlist id from a YouTube/YouTube Music URL or a raw id. */
export const parsePlaylistId = (input: string): string | undefined => {
  const trimmed = input.trim();
  if (trimmed === "") {
    return undefined;
  }
  if (PLAYLIST_ID_PATTERN.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (
      host !== "youtube.com" &&
      host !== "www.youtube.com" &&
      host !== "m.youtube.com" &&
      host !== "music.youtube.com"
    ) {
      return undefined;
    }
    const list = url.searchParams.get("list");
    return list !== null && PLAYLIST_ID_PATTERN.test(list) ? list : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Fetches up to `MAX_QUEUE_ITEMS` entries from a playlist.
 *
 * Throws on a failed session or HTTP refusal; the caller turns the error into a
 * panel notice. A playlist with no items resolves to an empty list.
 */
export const fetchPlaylistEntries = async (
  playlistId: string,
  getCookieString: () => Promise<string>
): Promise<readonly PlaylistEntry[]> => {
  const cookieString = await getCookieString();
  const session = await createInnerTubeSession(cookieString);
  const entries: PlaylistEntry[] = [];
  let continuation: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    // Continuation tokens are sequential: page N+1 needs token from page N.
    // oxlint-disable-next-line no-await-in-loop
    const response = await session.execute(
      "/browse",
      continuation === undefined
        ? { browseId: `VL${playlistId}` }
        : { continuation }
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`playlist request failed (${response.statusCode})`);
    }
    const parsed = parsePlaylistPage(response.data);
    for (const entry of parsed.entries) {
      if (entries.length >= MAX_QUEUE_ITEMS) {
        break;
      }
      entries.push(entry);
    }
    ({ continuation } = parsed);
    if (
      continuation === undefined ||
      parsed.entries.length === 0 ||
      entries.length >= MAX_QUEUE_ITEMS
    ) {
      break;
    }
  }
  return entries;
};
