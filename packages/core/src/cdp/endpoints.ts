/**
 * Pure endpoint classification for InnerTube traffic.
 *
 * Order matters: `/youtubei/v1/player/heartbeat` contains `/youtubei/v1/player`,
 * and a heartbeat body (`{"videoId":...,"sequenceNumber":...}`) is the
 * authoritative "this is what is actually playing" signal.
 */

import { isRecord, readString } from "../json";
import type { NetworkEndpoint } from "./network-events";

export const YOUTUBEI_MARKER = "/youtubei/";

const ENDPOINT_MATCHERS: readonly {
  readonly endpoint: NetworkEndpoint;
  readonly marker: string;
}[] = [
  { endpoint: "heartbeat", marker: "/youtubei/v1/player/heartbeat" },
  { endpoint: "player", marker: "/youtubei/v1/player" },
  { endpoint: "next", marker: "/youtubei/v1/next" },
  { endpoint: "browse", marker: "/youtubei/v1/browse" },
  { endpoint: "get_lyrics", marker: "/youtubei/v1/get_lyrics" },
  { endpoint: "get_transcript", marker: "/youtubei/v1/get_transcript" },
];

/** Endpoints whose response bodies are fetched at `loadingFinished`. */
export const BODY_ENDPOINTS: readonly NetworkEndpoint[] = [
  "player",
  "next",
  "browse",
  "get_lyrics",
  "get_transcript",
];

export const isYouTubeiUrl = (url: string): boolean =>
  url.includes(YOUTUBEI_MARKER);

export const classifyEndpoint = (
  url: string,
  requestJson: unknown
): NetworkEndpoint => {
  const matched = ENDPOINT_MATCHERS.find((matcher) =>
    url.includes(matcher.marker)
  );
  if (matched) {
    return matched.endpoint;
  }
  if (!isYouTubeiUrl(url)) {
    return "other";
  }
  const hasVideoId =
    isRecord(requestJson) && readString(requestJson, "videoId") !== null;
  return hasVideoId ? "heartbeat" : "other";
};

/** Path part of a URL, used only for the coverage report. */
export const urlPath = (url: string): string => {
  const withoutQuery = url.split("?")[0] ?? "";
  const schemeIndex = withoutQuery.indexOf("://");
  const path =
    schemeIndex === -1
      ? withoutQuery
      : withoutQuery.slice(schemeIndex + "://".length);
  const slashIndex = path.indexOf("/");
  return slashIndex === -1 ? "/" : path.slice(slashIndex);
};

/** Heartbeat bodies are plain JSON and carry the authoritative `videoId`. */
export const heartbeatVideoId = (requestJson: unknown): string | null => {
  if (!isRecord(requestJson)) {
    return null;
  }
  return readString(requestJson, "videoId");
};
