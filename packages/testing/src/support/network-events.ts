import type {
  JsonValue,
  NetworkEndpoint,
  NetworkRequestEvent,
  NetworkResponseEvent,
} from "@lounge/core";

/**
 * Builders for the interceptor's event shapes.
 *
 * Fixtures are typed more narrowly than `JsonValue` (they describe the keys the
 * scenarios assert on), so the cast to the payload type happens once, here, at
 * the boundary instead of in every test.
 */

export const networkRequest = (
  endpoint: NetworkEndpoint,
  url: string,
  requestJson?: unknown
): NetworkRequestEvent =>
  requestJson === undefined
    ? { endpoint, requestId: url, url }
    : { endpoint, requestId: url, requestJson: requestJson as JsonValue, url };

export const networkResponse = (
  endpoint: NetworkEndpoint,
  url: string,
  responseJson: unknown
): NetworkResponseEvent => ({
  endpoint,
  requestId: url,
  responseJson: responseJson as JsonValue,
  url,
});
