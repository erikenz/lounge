/**
 * CDP network interceptor — main-process, zero DOM coupling.
 *
 * Why the shape is what it is:
 * - `Network.enable` MUST pass `maxPostDataSize`; the default (0) silently omits
 *   request bodies, and heartbeat bodies are the authoritative playback signal.
 * - `Network.enable` also MUST pass response-buffer caps; the Chromium default
 *   lets every response body (media chunks, images, scripts) buffer up to
 *   100 MB per session, which no InnerTube JSON payload ever needs.
 * - Response bodies are only available at `Network.loadingFinished`. Calling
 *   `Network.getResponseBody` at `Network.responseReceived` returns
 *   "No data found".
 */

import { readRecord, readString } from "../json";
import type { JsonValue } from "../json";
import type {
  CdpDebuggerLike,
  CdpDetachListener,
  CdpMessageListener,
  WebContentsLike,
} from "./cdp-types";
import {
  BODY_ENDPOINTS,
  classifyEndpoint,
  isYouTubeiUrl,
  urlPath,
} from "./endpoints";
import type {
  CoverageReport,
  NetworkEndpoint,
  NetworkRequestEvent,
  NetworkResponseEvent,
  RequestHandler,
  ResponseHandler,
} from "./network-events";

export const CDP_PROTOCOL_VERSION = "1.3";
/** CRITICAL: 0 (the default) drops POST bodies. */
export const MAX_POST_DATA_SIZE = 1_000_000;
/**
 * Response-body buffer limits passed to `Network.enable`. Without them
 * Chromium buffers up to 100 MB of every response (including `googlevideo.com`
 * media chunks, images, and scripts) over a session. InnerTube JSON payloads
 * (`player`, `next`, `browse`, `get_lyrics`, `get_transcript`) are typically
 * 50–400 KB, so 2 MB per resource and 5 MB in total leave wide headroom while
 * keeping memory flat over long listening sessions.
 */
export const MAX_TOTAL_BUFFER_SIZE = 5_000_000;
export const MAX_RESOURCE_BUFFER_SIZE = 2_000_000;
/**
 * Upper bound on a response body that is parsed and handed to plugins.
 *
 * `Network.getResponseBody` returns whatever the peer sent, and a response body
 * becomes a main-process object graph that is then broadcast in the state
 * snapshot. A few megabytes is far above anything InnerTube ships and far below
 * what would hurt, so an oversized payload is refused rather than trusted.
 */
export const MAX_RESPONSE_BODY_SIZE = 5_000_000;
const MAX_UNMATCHED_PATHS = 25;

/** No-op: the shape `overlay.ts` uses for an unsubscriber that does nothing. */
const noop = (): void => undefined;
/** Unsubscriber for a handler registered on an interceptor that never attaches. */
const noopUnsubscribe = (): (() => void) => noop;

export interface NetworkInterceptor {
  /** Idempotent; also re-attaches after a debugger detach. */
  start: () => void;
  /** Idempotent teardown. */
  stop: () => void;
  /**
   * Points the interceptor at a fresh page: same handlers, new debugger.
   *
   * For a window the app has replaced (macOS activate): the old target is
   * gone, so this detaches from it, rebinds the debugger, and re-attaches on
   * the new page — without the callers having to rebuild everything wired to
   * this interceptor's events.
   */
  retarget: (target: WebContentsLike) => void;
  isAttached: () => boolean;
  onRequest: (handler: RequestHandler) => () => void;
  onResponse: (handler: ResponseHandler) => () => void;
  getCoverage: () => CoverageReport;
}

interface PendingRequest {
  readonly endpoint: NetworkEndpoint;
  readonly url: string;
  readonly requestJson: JsonValue | undefined;
}

interface RequestWillBeSent {
  readonly requestId: string;
  readonly url: string;
  readonly postData: unknown;
}

const emptyCounts = (): Record<NetworkEndpoint, number> => ({
  player: 0,
  next: 0,
  browse: 0,
  get_lyrics: 0,
  get_transcript: 0,
  heartbeat: 0,
  other: 0,
});

const parseJson = (value: unknown): JsonValue | undefined => {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(value) as JsonValue;
  } catch {
    return undefined;
  }
};

/**
 * A throwing handler is logged and the loop continues.
 *
 * Handlers are plugin code, so one bad subscriber must not drop the CDP event for
 * every other plugin: the failure is attributed to the channel and endpoint it
 * happened on instead of escaping into Electron's debugger dispatch.
 */
const reportHandlerError = (
  channel: "request" | "response",
  event: NetworkRequestEvent,
  error: unknown
): void => {
  console.error("[core] network handler failed", {
    channel,
    endpoint: event.endpoint,
    error,
  });
};

const readRequestId = (params: unknown): string | null => {
  const record = readRecord(params);
  return record ? readString(record, "requestId") : null;
};

const readRequestWillBeSent = (params: unknown): RequestWillBeSent | null => {
  const record = readRecord(params);
  if (!record) {
    return null;
  }
  const requestId = readString(record, "requestId");
  const request = readRecord(record.request);
  const url = request ? readString(request, "url") : null;
  if (requestId === null || requestId === "" || url === null || url === "") {
    return null;
  }
  return { requestId, url, postData: request ? request.postData : null };
};

/** Bodies arrive as `{body, base64Encoded}`; base64 payloads are skipped. */
const readResponseBody = (
  result: unknown,
  request: PendingRequest
): string | undefined => {
  const record = readRecord(result);
  if (!record || record.base64Encoded === true) {
    return undefined;
  }
  const body = readString(record, "body");
  if (body === null) {
    return undefined;
  }
  if (body.length > MAX_RESPONSE_BODY_SIZE) {
    // Parse cost and snapshot size both scale with the body, so the size is
    // checked before any of it is turned into objects.
    console.warn("[core] refusing oversized response body", {
      endpoint: request.endpoint,
      length: body.length,
      limit: MAX_RESPONSE_BODY_SIZE,
    });
    return undefined;
  }
  return body;
};

/**
 * A standalone NetworkInterceptor that never attaches a debugger.
 *
 * Chromium allows one debugger client per CDP target. When the app hands the
 * page's target to an external client (the `LOUNGE_REMOTE_DEBUGGING_PORT`
 * automation mode), the core must stay off the wire: every consumer of
 * `IntegrationCore` — the plugin runtime, MPRIS, the volume loop — still gets a
 * live store fed by video events, but no InnerTube traffic is intercepted and
 * no second debugger is attempted (a second attach on an owned target throws).
 */
export const createDormantNetworkInterceptor = (): NetworkInterceptor => {
  const counts = emptyCounts();
  return {
    // Deliberate no-ops: the dormant interceptor is the documented refusal to
    // attach, not missing logic.
    start: noop,
    stop: noop,
    retarget: noop,
    isAttached: () => false,
    onRequest: noopUnsubscribe,
    onResponse: noopUnsubscribe,
    getCoverage: () => ({
      counts,
      unmatchedYouTubeiRequests: 0,
      unmatchedYouTubeiPaths: [],
    }),
  };
};

export const createNetworkInterceptor = (
  target: WebContentsLike
): NetworkInterceptor => {
  const requestHandlers = new Set<RequestHandler>();
  const responseHandlers = new Set<ResponseHandler>();
  const pending = new Map<string, PendingRequest>();
  const counts = emptyCounts();
  const unmatchedPaths = new Set<string>();
  let unmatchedYouTubeiRequests = 0;
  let attached = false;
  let listening = false;
  let stopped = false;
  /** Rebound by `retarget`; every read and write goes through it. */
  let debuggerLike: CdpDebuggerLike = target.debugger;

  const emitRequest = (event: NetworkRequestEvent): void => {
    for (const handler of new Set(requestHandlers)) {
      try {
        handler(event);
      } catch (error) {
        reportHandlerError("request", event, error);
      }
    }
  };

  const emitResponse = (event: NetworkResponseEvent): void => {
    for (const handler of new Set(responseHandlers)) {
      try {
        handler(event);
      } catch (error) {
        reportHandlerError("response", event, error);
      }
    }
  };

  const recordCoverage = (endpoint: NetworkEndpoint, url: string): void => {
    counts[endpoint] += 1;
    if (endpoint !== "other") {
      return;
    }
    unmatchedYouTubeiRequests += 1;
    if (unmatchedPaths.size < MAX_UNMATCHED_PATHS) {
      unmatchedPaths.add(urlPath(url));
    }
  };

  const handleRequestWillBeSent = (params: unknown): void => {
    const described = readRequestWillBeSent(params);
    if (!described) {
      return;
    }
    // Non-InnerTube traffic (media chunks, images, scripts, analytics) is
    // dropped before any POST-body parsing or pending-request bookkeeping:
    // Lounge never inspects it, so zero work and zero allocations.
    if (!isYouTubeiUrl(described.url)) {
      return;
    }
    const requestJson = parseJson(described.postData);
    const endpoint = classifyEndpoint(described.url, requestJson);
    recordCoverage(endpoint, described.url);
    if (endpoint === "other") {
      return;
    }
    // Only body endpoints are looked up again at `loadingFinished`; every
    // other request-only endpoint (e.g. `heartbeat`) skips the map entirely.
    if (BODY_ENDPOINTS.includes(endpoint)) {
      pending.set(described.requestId, {
        endpoint,
        url: described.url,
        requestJson,
      });
    }
    emitRequest({
      endpoint,
      requestId: described.requestId,
      url: described.url,
      requestJson,
    });
  };

  const bodyHandler =
    (request: PendingRequest, requestId: string) =>
    (error: Error | null, result?: unknown): void => {
      if (stopped) {
        return;
      }
      emitResponse({
        endpoint: request.endpoint,
        requestId,
        url: request.url,
        requestJson: request.requestJson,
        responseJson: error
          ? undefined
          : parseJson(readResponseBody(result, request)),
      });
    };

  const fetchResponseBody = (
    request: PendingRequest,
    requestId: string
  ): void => {
    debuggerLike.send(
      "Network.getResponseBody",
      { requestId },
      bodyHandler(request, requestId)
    );
  };

  const handleLoadingFinished = (params: unknown): void => {
    const requestId = readRequestId(params);
    if (requestId === null || requestId === "") {
      return;
    }
    const request = pending.get(requestId);
    if (!request) {
      return;
    }
    pending.delete(requestId);
    if (!BODY_ENDPOINTS.includes(request.endpoint)) {
      return;
    }
    fetchResponseBody(request, requestId);
  };

  const handleLoadingFailed = (params: unknown): void => {
    const requestId = readRequestId(params);
    if (requestId !== null && requestId !== "") {
      pending.delete(requestId);
    }
  };

  const onMessage: CdpMessageListener = (
    _event: unknown,
    method: string,
    params: unknown
  ): void => {
    switch (method) {
      case "Network.requestWillBeSent": {
        handleRequestWillBeSent(params);
        break;
      }
      case "Network.loadingFinished": {
        handleLoadingFinished(params);
        break;
      }
      case "Network.loadingFailed": {
        handleLoadingFailed(params);
        break;
      }
      default: {
        break;
      }
    }
  };

  // Detach happens on navigation or renderer crash. Local state is dropped and
  // the next `start()` call re-attaches and re-enables the Network domain.
  const onDetach: CdpDetachListener = (): void => {
    attached = false;
    pending.clear();
  };

  const listen = (): void => {
    if (listening) {
      return;
    }
    listening = true;
    debuggerLike.on("message", onMessage);
    debuggerLike.on("detach", onDetach);
  };

  const unlisten = (): void => {
    if (!listening) {
      return;
    }
    listening = false;
    debuggerLike.removeListener("message", onMessage);
    debuggerLike.removeListener("detach", onDetach);
  };

  const start = (): void => {
    if (attached) {
      return;
    }
    stopped = false;
    listen();
    attached = true;
    const onAttached = (error?: Error | null): void => {
      if (error) {
        attached = false;
        return;
      }
      // Re-issued after every (re)attach: the settings are per session.
      debuggerLike.send("Network.enable", {
        maxPostDataSize: MAX_POST_DATA_SIZE,
        maxTotalBufferSize: MAX_TOTAL_BUFFER_SIZE,
        maxResourceBufferSize: MAX_RESOURCE_BUFFER_SIZE,
      });
    };
    try {
      debuggerLike.attach(CDP_PROTOCOL_VERSION, onAttached);
    } catch {
      // Electron throws when the target is already attached; treat as attached.
      attached = true;
    }
  };

  const stop = (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    attached = false;
    pending.clear();
    unlisten();
    try {
      debuggerLike.detach();
    } catch {
      // Already detached / target gone.
    }
  };

  const onRequest = (handler: RequestHandler): (() => void) => {
    requestHandlers.add(handler);
    return () => {
      requestHandlers.delete(handler);
    };
  };

  const onResponse = (handler: ResponseHandler): (() => void) => {
    responseHandlers.add(handler);
    return () => {
      responseHandlers.delete(handler);
    };
  };

  const getCoverage = (): CoverageReport => ({
    counts: { ...counts },
    unmatchedYouTubeiRequests,
    unmatchedYouTubeiPaths: [...unmatchedPaths],
  });

  const isAttached = (): boolean => attached;

  const retarget = (next: WebContentsLike): void => {
    // `stop` detaches from the dead target (swallowing the throw its destroyed
    // webContents raises) and unbinds the listeners; `start` re-attaches and
    // re-enables the Network domain on the fresh page.
    stop();
    debuggerLike = next.debugger;
    start();
  };

  return {
    getCoverage,
    isAttached,
    onRequest,
    onResponse,
    retarget,
    start,
    stop,
  };
};
