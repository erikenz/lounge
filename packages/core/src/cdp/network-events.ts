import type { JsonValue } from "../json";

/**
 * The plugin-facing hook API seam.
 *
 * `endpoint` is the only classification the interceptor performs; plugins added
 * later (ad-skip-block, downloader) subscribe to these events instead of
 * touching the page.
 */

export type NetworkEndpoint =
  | "player"
  | "next"
  | "browse"
  | "get_lyrics"
  | "get_transcript"
  | "heartbeat"
  | "other";

export interface NetworkRequestEvent {
  readonly endpoint: NetworkEndpoint;
  readonly requestId: string;
  readonly url: string;
  readonly requestJson?: JsonValue;
}

export interface NetworkResponseEvent extends NetworkRequestEvent {
  readonly responseJson?: JsonValue;
}

export interface CoverageReport {
  /** Requests seen per classified endpoint (including `other`). */
  readonly counts: Readonly<Record<NetworkEndpoint, number>>;
  /** `/youtubei/*` requests that matched no watched endpoint. */
  readonly unmatchedYouTubeiRequests: number;
  /** Distinct paths of those unmatched requests (bounded sample). */
  readonly unmatchedYouTubeiPaths: readonly string[];
}

export type RequestHandler = (event: NetworkRequestEvent) => void;
export type ResponseHandler = (event: NetworkResponseEvent) => void;
