/**
 * `player` response parser.
 *
 * A player response records FACTS about a video; it never implies "now
 * playing" because prefetches arrive out of order.
 */

import { deepFindAll, deepFindRecord } from "../deep-find";
import {
  isRecord,
  normalizeUrl,
  readArray,
  readNumber,
  readString,
} from "../json";
import type { JsonValue, UntrustedRecord } from "../json";
import type { PlayabilityStatus, Thumbnail, Track } from "../types";

export interface PlayerInfo {
  readonly videoId: string;
  readonly title: string;
  readonly author: string;
  readonly lengthSeconds: number;
  readonly thumbnails: readonly Thumbnail[];
  readonly playabilityStatus: PlayabilityStatus | null;
  /** Convenience view of the same data for the facts store. */
  readonly track: Track;
}

const toThumbnails = (details: UntrustedRecord): Thumbnail[] => {
  const { thumbnail } = details;
  const entries = isRecord(thumbnail) ? readArray(thumbnail, "thumbnails") : [];
  const thumbnails: Thumbnail[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) {
      continue;
    }
    const url = readString(entry, "url");
    if (url === null || url === "") {
      continue;
    }
    thumbnails.push({
      url: normalizeUrl(url),
      width: readNumber(entry, "width") ?? 0,
      height: readNumber(entry, "height") ?? 0,
    });
  }
  return thumbnails;
};

const toPlayabilityStatus = (
  responseJson: JsonValue
): PlayabilityStatus | null => {
  const status = deepFindRecord(responseJson, "playabilityStatus");
  if (!status) {
    return null;
  }
  const value = readString(status, "status");
  if (value === null || value === "") {
    return null;
  }
  return { status: value, reason: readString(status, "reason") };
};

const toPlayerInfo = (details: unknown): PlayerInfo | null => {
  if (!isRecord(details)) {
    return null;
  }
  const videoId = readString(details, "videoId");
  if (videoId === null || videoId === "") {
    return null;
  }
  const title = readString(details, "title") ?? "";
  const author = readString(details, "author") ?? "";
  const lengthSeconds = readNumber(details, "lengthSeconds") ?? 0;
  const thumbnails = toThumbnails(details);
  return {
    videoId,
    title,
    author,
    lengthSeconds,
    thumbnails,
    playabilityStatus: null,
    track: { videoId, title, author, lengthSeconds, thumbnails },
  };
};

/**
 * Finds the first usable `videoDetails` at any depth. Returns `null` when the
 * response carries no usable details (never throws on shape changes).
 */
export const parsePlayer = (responseJson: JsonValue): PlayerInfo | null => {
  for (const candidate of deepFindAll(responseJson, "videoDetails")) {
    const info = toPlayerInfo(candidate);
    if (info) {
      return { ...info, playabilityStatus: toPlayabilityStatus(responseJson) };
    }
  }
  return null;
};
