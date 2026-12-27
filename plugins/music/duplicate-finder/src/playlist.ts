/** Parsing YouTube Music / YouTube playlist browse responses. */
import type { JsonValue } from "@lounge/store";

import type { PlaylistItem } from "./duplicates";

export interface PlaylistPage {
  readonly continuation?: string;
  readonly editable: boolean;
  readonly items: readonly PlaylistItem[];
  readonly title?: string;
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

const parsePlaylistVideo = (renderer: unknown): PlaylistItem | undefined => {
  const videoId = child(renderer, "videoId");
  if (typeof videoId !== "string" || videoId === "") {
    return undefined;
  }
  const setVideoId = child(renderer, "setVideoId");
  return {
    author:
      textOf(child(renderer, "shortBylineText")) ??
      textOf(child(renderer, "longBylineText")) ??
      "",
    durationText: textOf(child(renderer, "lengthText")),
    setVideoId:
      typeof setVideoId === "string" && setVideoId !== ""
        ? setVideoId
        : undefined,
    title: textOf(child(renderer, "title")) ?? "",
    videoId,
  };
};

const parseMusicItem = (renderer: unknown): PlaylistItem | undefined => {
  const videoId =
    (typeof child(child(renderer, "playlistItemData"), "videoId") === "string"
      ? (child(child(renderer, "playlistItemData"), "videoId") as string)
      : undefined) ?? watchVideoId(renderer);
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
  const setVideoId = child(renderer, "setVideoId");
  return {
    author: columnText(1) ?? "",
    durationText: fixedText(0),
    setVideoId:
      typeof setVideoId === "string" && setVideoId !== ""
        ? setVideoId
        : undefined,
    title: columnText(0) ?? "",
    videoId,
  };
};

const continuationTokenFrom = (node: unknown): string | undefined => {
  const command = firstOfKey(node, "continuationCommand");
  const token = child(command, "token");
  return typeof token === "string" && token !== "" ? token : undefined;
};

const itemsFromHostContents = (
  contents: readonly unknown[]
): {
  readonly continuation?: string;
  readonly items: readonly PlaylistItem[];
} => {
  const items: PlaylistItem[] = [];
  let continuation: string | undefined;
  for (const entry of contents) {
    const video = child(entry, "playlistVideoRenderer");
    if (video !== undefined) {
      const item = parsePlaylistVideo(video);
      if (item !== undefined) {
        items.push(item);
      }
      continue;
    }
    const music = child(entry, "musicResponsiveListItemRenderer");
    if (music !== undefined) {
      const item = parseMusicItem(music);
      if (item !== undefined) {
        items.push(item);
      }
      continue;
    }
    if (isRecord(entry) && "continuationItemRenderer" in entry) {
      continuation = continuationTokenFrom(entry.continuationItemRenderer);
    }
  }
  return continuation === undefined ? { items } : { continuation, items };
};

interface PlaylistHost {
  readonly contents: readonly unknown[];
  readonly editable: boolean;
  readonly node: unknown;
}

const findPlaylistHost = (data: unknown): PlaylistHost | undefined => {
  const playlistList = firstOfKey(data, "playlistVideoListRenderer");
  if (isRecord(playlistList) && Array.isArray(playlistList.contents)) {
    return {
      contents: playlistList.contents,
      editable: playlistList.isEditable === true,
      node: playlistList,
    };
  }
  const musicShelf = firstOfKey(data, "musicPlaylistShelfRenderer");
  if (isRecord(musicShelf) && Array.isArray(musicShelf.contents)) {
    return {
      contents: musicShelf.contents,
      editable: musicShelf.isEditable === true,
      node: musicShelf,
    };
  }
  const append = firstOfKey(data, "appendContinuationItemsAction");
  if (isRecord(append) && Array.isArray(append.continuationItems)) {
    return {
      contents: append.continuationItems,
      editable: false,
      node: append,
    };
  }
  const continuation = firstOfKey(data, "continuationContents");
  if (isRecord(continuation)) {
    for (const key of [
      "playlistVideoListContinuation",
      "musicPlaylistShelfContinuation",
    ]) {
      const node = child(continuation, key);
      if (isRecord(node) && Array.isArray(node.contents)) {
        return { contents: node.contents, editable: false, node };
      }
    }
  }
  return undefined;
};

const hostContinuation = (host: PlaylistHost): string | undefined => {
  for (const entry of host.contents) {
    if (isRecord(entry) && "continuationItemRenderer" in entry) {
      const token = continuationTokenFrom(entry.continuationItemRenderer);
      if (token !== undefined) {
        return token;
      }
    }
  }
  const continuations = child(host.node, "continuations");
  if (Array.isArray(continuations)) {
    for (const continuation of continuations) {
      const token = child(
        child(continuation, "nextContinuationData"),
        "continuation"
      );
      if (typeof token === "string" && token !== "") {
        return token;
      }
    }
  }
  return continuationTokenFrom(host.node);
};

const parseHeaderTitle = (data: unknown): string | undefined => {
  for (const key of [
    "musicEditablePlaylistDetailHeaderRenderer",
    "musicResponsiveHeaderRenderer",
    "musicDetailHeaderRenderer",
    "playlistSidebarPrimaryInfoRenderer",
    "playlistMetadataRenderer",
  ]) {
    const header = firstOfKey(data, key);
    if (header === undefined) {
      continue;
    }
    const title = textOf(child(header, "title"));
    if (title !== undefined && title !== "") {
      return title;
    }
  }
  return undefined;
};

/**
 * Parses one browse response page into entries, continuation and metadata.
 *
 * Playlist items live inside the playlist list/shelf renderer (or the
 * continuation action's `continuationItems`). Deliberately reads only that
 * host: YouTube appends a second continuation on the same browse response for
 * the "Suggestions" section, whose items are recommendations, not playlist
 * entries. Following the host's own continuation keeps pagination on the
 * playlist and never counts suggested tracks as duplicates.
 */
export const parsePlaylistPage = (data: unknown): PlaylistPage => {
  const host = findPlaylistHost(data);
  let items: readonly PlaylistItem[] = [];
  let continuation: string | undefined;
  if (host === undefined) {
    // Album pages and simplified fixtures have no playlist host; collect the
    // item renderers directly and leave them read-only.
    const collected: PlaylistItem[] = [];
    const queue: unknown[] = [data];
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
      if ("playlistVideoRenderer" in node) {
        const item = parsePlaylistVideo(node.playlistVideoRenderer);
        if (item !== undefined) {
          collected.push(item);
        }
        continue;
      }
      if ("musicResponsiveListItemRenderer" in node) {
        const item = parseMusicItem(node.musicResponsiveListItemRenderer);
        if (item !== undefined) {
          collected.push(item);
        }
        continue;
      }
      for (const value of Object.values(node)) {
        queue.push(value);
      }
    }
    items = collected;
  } else {
    ({ items } = itemsFromHostContents(host.contents));
    continuation = hostContinuation(host);
  }

  const editableHeader =
    firstOfKey(data, "musicEditablePlaylistDetailHeaderRenderer") !== undefined;
  const editable = (host?.editable ?? false) || editableHeader;
  const title = parseHeaderTitle(data);

  return {
    ...(continuation === undefined ? {} : { continuation }),
    editable,
    items,
    ...(title === undefined ? {} : { title }),
  };
};
