import { createIntegrationCore } from "@lounge/core";
import type {
  CdpDebuggerLike,
  CdpDetachListener,
  CdpMessageListener,
  IntegrationCore,
  LoungeState,
  VideoEventPayload,
  VideoEventSource,
  WebContentsLike,
} from "@lounge/core";

/**
 * Test harness for the integration layer.
 *
 * `@lounge/core` ships its own fake for its unit tests, but that one serves one
 * response body at a time. Scenarios here deliver many responses out of order,
 * so this fake keeps a body per `requestId` and can drive request-only traffic
 * (the heartbeat) through the real `createNetworkInterceptor`.
 */

const RESPONSE_BODY_METHOD = "Network.getResponseBody";

export interface DeliverResponseOptions {
  readonly body: unknown;
  readonly postData?: unknown;
  readonly requestId?: string;
  readonly url: string;
}

export interface DeliverRequestOptions {
  readonly postData?: unknown;
  readonly requestId?: string;
  readonly url: string;
}

export interface DeliverResponseBodyOptions {
  readonly body: unknown;
  readonly requestId: string;
}

export interface FakeCdp {
  readonly webContents: WebContentsLike;
  attachCalls: () => number;
  detachCalls: () => number;
  isAttached: () => boolean;
  sentMethods: () => readonly string[];
  emitDetach: (reason: string) => void;
  deliverRequest: (options: DeliverRequestOptions) => void;
  deliverResponse: (options: DeliverResponseOptions) => void;
  /** Only the body of an already-requested response: real CDP's second half. */
  deliverResponseBody: (options: DeliverResponseBodyOptions) => void;
}

const toPostData = (value: unknown): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
};

export const createFakeCdp = (): FakeCdp => {
  const sent: string[] = [];
  const bodies = new Map<string, string>();
  const pendingBodies = new Map<string, string | null>();
  const messageListeners = new Set<CdpMessageListener>();
  const detachListeners = new Set<CdpDetachListener>();
  let attachCount = 0;
  let detachCount = 0;
  let attached = false;

  const debuggerLike: CdpDebuggerLike = {
    attach: (_protocolVersion, done) => {
      attachCount += 1;
      attached = true;
      done?.(null);
    },
    detach: (done) => {
      detachCount += 1;
      attached = false;
      done?.(null);
    },
    send: (method, params, done) => {
      sent.push(method);
      if (method === RESPONSE_BODY_METHOD) {
        const requestId =
          typeof params?.requestId === "string" ? params.requestId : "";
        const body = bodies.get(requestId) ?? pendingBodies.get(requestId);
        if (body === null || body === undefined) {
          done?.(new Error("No data found"));
          return;
        }
        done?.(null, { base64Encoded: false, body });
        return;
      }
      done?.(null, {});
    },
    on: ((event: "message" | "detach", listener: never) => {
      if (event === "message") {
        messageListeners.add(listener);
        return;
      }
      detachListeners.add(listener);
    }) as CdpDebuggerLike["on"],
    removeListener: ((event: "message" | "detach", listener: never) => {
      if (event === "message") {
        messageListeners.delete(listener);
        return;
      }
      detachListeners.delete(listener);
    }) as CdpDebuggerLike["removeListener"],
    removeAllListeners: (event) => {
      if (event === "message") {
        messageListeners.clear();
        return;
      }
      detachListeners.clear();
    },
  };

  const emit = (method: string, params: unknown): void => {
    for (const listener of new Set(messageListeners)) {
      listener(null, method, params);
    }
  };

  return {
    attachCalls: () => attachCount,
    deliverRequest: ({ postData, requestId, url }) => {
      emit("Network.requestWillBeSent", {
        request: { method: "POST", postData: toPostData(postData), url },
        requestId: requestId ?? url,
      });
    },
    deliverResponseBody: ({ body, requestId }) => {
      pendingBodies.set(
        requestId,
        typeof body === "string" ? body : JSON.stringify(body)
      );
      emit("Network.loadingFinished", { requestId });
    },
    deliverResponse: ({ body, postData, requestId, url }) => {
      const id = requestId ?? `${url}#${bodies.size + pendingBodies.size}`;
      pendingBodies.set(
        id,
        typeof body === "string" ? body : JSON.stringify(body)
      );
      emit("Network.requestWillBeSent", {
        request: { method: "POST", postData: toPostData(postData), url },
        requestId: id,
      });
      emit("Network.loadingFinished", { requestId: id });
    },
    detachCalls: () => detachCount,
    emitDetach: (reason) => {
      for (const listener of new Set(detachListeners)) {
        listener(null, reason);
      }
    },
    isAttached: () => attached,
    sentMethods: () => [...sent],
    webContents: { debugger: debuggerLike },
  } satisfies FakeCdp;
};

/** Renderer-side seam: the app forwards video element events through this. */
export interface VideoEmitter {
  readonly source: VideoEventSource;
  emit: (event: VideoEventPayload) => void;
  subscriberCount: () => number;
}

export const createVideoEmitter = (): VideoEmitter => {
  const handlers = new Set<(event: VideoEventPayload) => void>();
  return {
    emit: (event) => {
      for (const handler of new Set(handlers)) {
        handler(event);
      }
    },
    source: {
      subscribe: (handler) => {
        handlers.add(handler);
        return () => {
          handlers.delete(handler);
        };
      },
    },
    subscriberCount: () => handlers.size,
  };
};

export interface Harness {
  readonly cdp: FakeCdp;
  readonly core: IntegrationCore;
  readonly video: VideoEmitter;
  state: () => LoungeState;
  /** One network response, delivered through the real interceptor. */
  deliver: (
    url: string,
    body: unknown,
    options?: { postData?: unknown; requestId?: string }
  ) => void;
  /** One request-only event (heartbeat bodies never get a response body). */
  request: (
    url: string,
    postData?: unknown,
    options?: { requestId?: string }
  ) => void;
  /**
   * The body of a response whose request was delivered earlier: the two halves
   * of a request/response pair, separated in time as they are on the wire.
   */
  finish: (requestId: string, body: unknown) => void;
  emitVideo: (event: VideoEventPayload) => void;
  stop: () => void;
}

let requestCounter = 0;

/** Wires a fresh fake CDP transport into `createIntegrationCore`. */
export const createHarness = (): Harness => {
  const cdp = createFakeCdp();
  const video = createVideoEmitter();
  const core = createIntegrationCore({
    videoEvents: video.source,
    webContentsLike: cdp.webContents,
  });

  return {
    cdp,
    core,
    deliver: (url, body, options = {}) => {
      requestCounter += 1;
      cdp.deliverResponse({
        body,
        postData: options.postData,
        requestId: options.requestId ?? `request-${requestCounter}`,
        url,
      });
    },
    emitVideo: (event) => {
      video.emit(event);
    },
    finish: (requestId, body) => {
      cdp.deliverResponseBody({ body, requestId });
    },
    request: (url, postData, options = {}) => {
      requestCounter += 1;
      cdp.deliverRequest({
        postData,
        requestId: options.requestId ?? `request-${requestCounter}`,
        url,
      });
    },
    state: () => core.store.get(),
    stop: () => {
      core.stop();
    },
    video,
  };
};
