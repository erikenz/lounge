/**
 * Public API of `@lounge/core`.
 *
 * Consumed as TypeScript source (Bundler resolution).
 */

export type {
  Lyrics,
  LoungeState,
  PlayabilityStatus,
  PlaybackPatch,
  PlaybackState,
  StaticLyrics,
  Thumbnail,
  TimedLyric,
  TimedLyrics,
  Track,
  VideoHookHealth,
} from "./types";

export type { JsonValue } from "./json";
export {
  isRecord,
  parseClockDuration,
  readRecord,
  readString,
  readText,
} from "./json";
export type { UntrustedRecord } from "./json";

export { CHART_COUNTRY_OPTIONS } from "./chart-countries";
export type { ChartCountryOption } from "./chart-countries";

export { deepFind, deepFindAll, deepFindRecord } from "./deep-find";
export type { KeyMatcher } from "./deep-find";

export {
  CDP_PROTOCOL_VERSION,
  MAX_POST_DATA_SIZE,
  createNetworkInterceptor,
} from "./cdp/interceptor";
export type { NetworkInterceptor } from "./cdp/interceptor";
export type {
  CdpDebuggerLike,
  CdpDetachListener,
  CdpMessageListener,
  WebContentsLike,
} from "./cdp/cdp-types";
export type {
  CoverageReport,
  NetworkEndpoint,
  NetworkRequestEvent,
  NetworkResponseEvent,
  RequestHandler,
  ResponseHandler,
} from "./cdp/network-events";
export {
  BODY_ENDPOINTS,
  classifyEndpoint,
  heartbeatVideoId,
  isYouTubeiUrl,
  urlPath,
} from "./cdp/endpoints";
export { ENDPOINT_MARKERS } from "./cdp/endpoint-markers";
export type { EndpointMarker, MarkedEndpoint } from "./cdp/endpoint-markers";

export { NO_LYRICS, parseBrowseLyrics } from "./parse/parse-lyrics";
export type { ParsedLyrics } from "./parse/parse-lyrics";
export { parseTranscript } from "./parse/parse-transcript";
export { parseNext } from "./parse/parse-next";
export type { ParsedNext } from "./parse/parse-next";
export { parsePlayer } from "./parse/parse-player";
export type { PlayerInfo } from "./parse/parse-player";

export {
  RECENT_TRACKS_CAPACITY,
  TRACK_DURATION_TOLERANCE_SECONDS,
  createRecentTracks,
} from "./resolve/recent-tracks";
export type { RecentTrackFact, RecentTracks } from "./resolve/recent-tracks";

export { createNowPlayingResolver } from "./resolve/resolver";
export type {
  NowPlayingResolver,
  NowPlayingResolverOptions,
  ResolverEffect,
  TrackChangeReason,
  VideoEvent,
  VideoEventPayload,
  VideoEventSource,
  VideoEventType,
} from "./resolve/resolver";

export { createInitialState, createLoungeStore } from "./state/store";
export type { LoungeStore, StateListener } from "./state/store";

export { createIntegrationCore } from "./integration-core";
export type {
  IntegrationCore,
  IntegrationCoreOptions,
} from "./integration-core";

export { YOUTUBE_SELECTORS } from "./youtube-selectors";
export type { YoutubeSelectors } from "./youtube-selectors";
