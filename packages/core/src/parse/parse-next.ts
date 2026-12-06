/**
 * `next` response parser — queue items and continuation detection.
 *
 * The first item of a NON-continuation response is the weak "now playing"
 * anchor; the resolver only uses it when nothing stronger is known.
 */

import { deepFind, deepFindAll } from "../deep-find";
import {
  isRecord,
  parseClockDuration,
  readNumber,
  readString,
  readText,
} from "../json";
import type { JsonValue } from "../json";
import type { Thumbnail, Track } from "../types";

export interface ParsedNext {
  readonly queueItems: readonly Track[];
  readonly isContinuation: boolean;
}

const CONTINUATION_MARKER = "continuation=";

const toThumbnails = (record: Record<string, unknown>): Thumbnail[] => {
  const thumbnails: Thumbnail[] = [];
  for (const entry of deepFindAll(record, "thumbnail")) {
    if (!isRecord(entry)) {
      continue;
    }
    for (const candidate of Array.isArray(entry["thumbnails"])
      ? entry["thumbnails"]
      : []) {
      if (!isRecord(candidate)) {
        continue;
      }
      const url = readString(candidate, "url");
      if (!url) {
        continue;
      }
      thumbnails.push({
        url,
        width: readNumber(candidate, "width") ?? 0,
        height: readNumber(candidate, "height") ?? 0,
      });
    }
    break;
  }
  return thumbnails;
};

const readLengthSeconds = (record: Record<string, unknown>): number => {
  const numeric = readNumber(record, "lengthSeconds");
  if (numeric !== null) {
    return numeric;
  }
  const fromText = parseClockDuration(readText(record["lengthText"]));
  return fromText ?? 0;
};

const toTrack = (renderer: unknown): Track | null => {
  if (!isRecord(renderer)) {
    return null;
  }
  const videoId =
    readString(renderer, "videoId") ??
    readString(safeRecord(renderer["navigationEndpoint"]), "videoId");
  if (!videoId) {
    return null;
  }
  const author =
    readText(renderer["shortBylineText"]) ||
    readText(renderer["longBylineText"]);
  return {
    videoId,
    title: readText(renderer["title"]),
    author,
    lengthSeconds: readLengthSeconds(renderer),
    thumbnails: toThumbnails(renderer),
  };
};

const safeRecord = (value: unknown): Record<string, unknown> =>
  isRecord(value) ? value : {};

/**
 * A wrapper renderer carries a `primaryRenderer` (the queue entry) plus
 * `counterpart` entries (alternate versions offered in the row menu). Counterpart
 * renderers are not queue items, so they are excluded by object identity.
 */
const collectCounterpartRenderers = (responseJson: JsonValue): Set<unknown> => {
  const excluded = new Set<unknown>();
  for (const counterpart of deepFindAll(responseJson, "counterpart")) {
    for (const renderer of deepFindAll(
      counterpart,
      "playlistPanelVideoRenderer"
    )) {
      excluded.add(renderer);
    }
  }
  return excluded;
};

const collectQueueItems = (responseJson: JsonValue): Track[] => {
  const items: Track[] = [];
  const seen = new Set<string>();
  const excluded = collectCounterpartRenderers(responseJson);
  const add = (renderer: unknown): void => {
    if (excluded.has(renderer)) {
      return;
    }
    const track = toTrack(renderer);
    if (!track || seen.has(track.videoId)) {
      return;
    }
    seen.add(track.videoId);
    items.push(track);
  };
  for (const panel of deepFindAll(responseJson, "playlistPanelVideoRenderer")) {
    add(panel);
  }
  for (const wrapper of deepFindAll(
    responseJson,
    "playlistPanelVideoWrapperRenderer"
  )) {
    const primary = deepFind(wrapper, "primaryRenderer");
    for (const inner of deepFindAll(primary, "playlistPanelVideoRenderer")) {
      add(inner);
    }
  }
  return items;
};

export const parseNext = (
  responseJson: JsonValue,
  url: string
): ParsedNext => ({
  queueItems: collectQueueItems(responseJson),
  isContinuation: url.includes(CONTINUATION_MARKER),
});
