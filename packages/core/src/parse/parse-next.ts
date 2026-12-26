/**
 * `next` response parser — queue items and continuation detection.
 *
 * The first item of a NON-continuation response is the weak "now playing"
 * anchor; the resolver only uses it when nothing stronger is known.
 */

import { deepFindAll } from "../deep-find";
import {
  isRecord,
  normalizeUrl,
  parseClockDuration,
  readNumber,
  readString,
  readText,
} from "../json";
import type { JsonValue, UntrustedRecord } from "../json";
import type { Thumbnail, Track } from "../types";

export interface ParsedNext {
  readonly queueItems: readonly Track[];
  readonly isContinuation: boolean;
}

const CONTINUATION_MARKER = "continuation=";

/**
 * Upper bound on queue items taken from one `/next` response.
 *
 * The queue is a bounded, ordered window: it is read from now playing down, so
 * the tail is past anything a reader can reach. Stopping at the limit keeps a
 * crafted or corrupted payload from building an arbitrarily large track list
 * that would then be merged into the state snapshot broadcast to every window.
 */
export const MAX_QUEUE_ITEMS = 200;

const toThumbnails = (record: UntrustedRecord): Thumbnail[] => {
  const thumbnails: Thumbnail[] = [];
  for (const entry of deepFindAll(record, "thumbnail")) {
    if (!isRecord(entry)) {
      continue;
    }
    const candidates = Array.isArray(entry.thumbnails) ? entry.thumbnails : [];
    const before = thumbnails.length;
    for (const candidate of candidates) {
      if (!isRecord(candidate)) {
        continue;
      }
      const url = readString(candidate, "url");
      if (url === null || url === "") {
        continue;
      }
      thumbnails.push({
        url: normalizeUrl(url),
        width: readNumber(candidate, "width") ?? 0,
        height: readNumber(candidate, "height") ?? 0,
      });
    }
    if (thumbnails.length > before) {
      // The first record with usable thumbnails is the video's own; anything
      // deeper belongs to another element. A placeholder record
      // (`thumbnails: []`) is not one, so it is skipped instead of ending the
      // search.
      break;
    }
  }
  return thumbnails;
};

const readLengthSeconds = (record: UntrustedRecord): number => {
  const numeric = readNumber(record, "lengthSeconds");
  if (numeric !== null) {
    return numeric;
  }
  const fromText = parseClockDuration(readText(record.lengthText));
  return fromText ?? 0;
};

const toTrack = (renderer: unknown): Track | null => {
  if (!isRecord(renderer)) {
    return null;
  }
  const videoId =
    readString(renderer, "videoId") ??
    readString(safeRecord(renderer.navigationEndpoint), "videoId");
  if (videoId === null || videoId === "") {
    return null;
  }
  const author =
    readText(renderer.shortBylineText) || readText(renderer.longBylineText);
  return {
    videoId,
    title: readText(renderer.title),
    author,
    lengthSeconds: readLengthSeconds(renderer),
    thumbnails: toThumbnails(renderer),
  };
};

const safeRecord = (value: unknown): UntrustedRecord =>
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

/**
 * Every renderer in one pass: `deepFindAll` already reaches the
 * `primaryRenderer` inside a wrapper, so no second pass is needed.
 *
 * Repeated video ids are kept verbatim: a queue may legitimately hold the same
 * song twice. Deduplication belongs to the continuation merge in the resolver,
 * where repeated ids come from overlapping windows of the same queue.
 */
const collectQueueItems = (responseJson: JsonValue): Track[] => {
  const items: Track[] = [];
  const excluded = collectCounterpartRenderers(responseJson);
  for (const renderer of deepFindAll(
    responseJson,
    "playlistPanelVideoRenderer"
  )) {
    if (items.length >= MAX_QUEUE_ITEMS) {
      break;
    }
    if (excluded.has(renderer)) {
      continue;
    }
    const track = toTrack(renderer);
    if (track) {
      items.push(track);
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
