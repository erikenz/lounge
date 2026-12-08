/**
 * The InnerTube endpoint table: which URL marker means which endpoint.
 *
 * Order matters: `/youtubei/v1/player/heartbeat` contains `/youtubei/v1/player`,
 * and a heartbeat body (`{"videoId":...,"sequenceNumber":...}`) is the
 * authoritative "this is what is actually playing" signal, so the more specific
 * marker is tested first.
 *
 * Deliberately free of imports. `tools/fixture-recorder` runs this repo's
 * TypeScript through Node's type stripping, which resolves neither this repo's
 * bundler-style relative imports nor `node_modules`, so the one table both
 * consumers read lives in a leaf module they can both load.
 */

/** An endpoint that carries a stable URL marker — everything except `other`. */
export type MarkedEndpoint =
  | "player"
  | "next"
  | "browse"
  | "get_lyrics"
  | "get_transcript"
  | "heartbeat";

export interface EndpointMarker {
  readonly endpoint: MarkedEndpoint;
  readonly marker: string;
}

/** Marker per endpoint, most specific first. */
export const ENDPOINT_MARKERS: readonly EndpointMarker[] = [
  { endpoint: "heartbeat", marker: "/youtubei/v1/player/heartbeat" },
  { endpoint: "player", marker: "/youtubei/v1/player" },
  { endpoint: "next", marker: "/youtubei/v1/next" },
  { endpoint: "browse", marker: "/youtubei/v1/browse" },
  { endpoint: "get_lyrics", marker: "/youtubei/v1/get_lyrics" },
  { endpoint: "get_transcript", marker: "/youtubei/v1/get_transcript" },
];
