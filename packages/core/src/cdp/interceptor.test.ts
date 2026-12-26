import { describe, expect, it, vi } from "vitest";

import { createFakeWebContents } from "../test-support/fake-web-contents";
import type { CdpDetachListener, CdpMessageListener } from "./cdp-types";
import {
  CDP_PROTOCOL_VERSION,
  MAX_POST_DATA_SIZE,
  MAX_RESOURCE_BUFFER_SIZE,
  MAX_RESPONSE_BODY_SIZE,
  MAX_TOTAL_BUFFER_SIZE,
  createNetworkInterceptor,
} from "./interceptor";
import type {
  NetworkRequestEvent,
  NetworkResponseEvent,
} from "./network-events";

const PLAYER_URL =
  "https://music.youtube.com/youtubei/v1/player?prettyPrint=false";
const HEARTBEAT_URL =
  "https://music.youtube.com/youtubei/v1/player/heartbeat?prettyPrint=false";
const NEXT_URL = "https://music.youtube.com/youtubei/v1/next?prettyPrint=false";
const LIKE_URL =
  "https://music.youtube.com/youtubei/v1/like/like?prettyPrint=false";
const IMAGE_URL = "https://lh3.googleusercontent.com/cover.jpg";

const requestWillBeSent = (
  requestId: string,
  url: string,
  postData?: string
) => ({
  requestId,
  request: {
    url,
    method: postData !== undefined && postData !== "" ? "POST" : "GET",
    postData,
  },
});

/** A valid JSON string body of exactly `size` characters. */
const jsonBodyOfSize = (size: number): string => `"${"x".repeat(size - 2)}"`;

describe("network interceptor", () => {
  it("attaches with CDP 1.3 and enables Network with a large post-data budget", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    interceptor.start();

    const [attach] = fake.sentCommands();

    expect(attach?.method).toBe("Debugger.attach");
    expect(attach?.params).toStrictEqual({
      protocolVersion: CDP_PROTOCOL_VERSION,
    });
    expect(fake.sentCommands()[1]).toStrictEqual({
      method: "Network.enable",
      params: {
        maxPostDataSize: MAX_POST_DATA_SIZE,
        maxTotalBufferSize: MAX_TOTAL_BUFFER_SIZE,
        maxResourceBufferSize: MAX_RESOURCE_BUFFER_SIZE,
      },
    });
    expect(MAX_POST_DATA_SIZE).toBe(1_000_000);
    expect(MAX_TOTAL_BUFFER_SIZE).toBe(5_000_000);
    expect(MAX_RESOURCE_BUFFER_SIZE).toBe(2_000_000);
    expect(interceptor.isAttached()).toBe(true);
  });

  it("is idempotent when started twice", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    interceptor.start();
    interceptor.start();

    expect(fake.attachCalls()).toBe(1);
    expect(
      fake.sentMethods().filter((method) => method === "Network.enable")
    ).toHaveLength(1);
  });

  it("captures heartbeat POST bodies as requests, without fetching bodies", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const onRequest = vi.fn<(event: NetworkRequestEvent) => void>();
    const onResponse = vi.fn<(event: NetworkResponseEvent) => void>();
    interceptor.onRequest(onRequest);
    interceptor.onResponse(onResponse);
    interceptor.start();

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent(
        "hb-1",
        HEARTBEAT_URL,
        JSON.stringify({ videoId: "abc", sequenceNumber: 3 })
      )
    );

    expect(onRequest).toHaveBeenCalledWith({
      endpoint: "heartbeat",
      requestId: "hb-1",
      url: HEARTBEAT_URL,
      requestJson: { videoId: "abc", sequenceNumber: 3 },
    });

    fake.emitMessage("Network.loadingFinished", { requestId: "hb-1" });

    expect(onResponse).not.toHaveBeenCalled();
    expect(fake.sentMethods()).not.toContain("Network.getResponseBody");
  });

  it("fetches response bodies only at loadingFinished", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const onResponse = vi.fn<(event: NetworkResponseEvent) => void>();
    interceptor.onResponse(onResponse);
    interceptor.start();
    fake.setResponseBody(JSON.stringify({ videoDetails: { videoId: "abc" } }));

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", PLAYER_URL, JSON.stringify({ videoId: "abc" }))
    );

    // CRITICAL: nothing may be read at responseReceived time.
    fake.emitMessage("Network.responseReceived", {
      requestId: "req-1",
      response: { url: PLAYER_URL },
    });

    expect(fake.sentMethods()).not.toContain("Network.getResponseBody");
    expect(onResponse).not.toHaveBeenCalled();

    fake.emitMessage("Network.loadingFinished", { requestId: "req-1" });

    expect(onResponse).toHaveBeenCalledOnce();
    expect(onResponse.mock.calls[0]?.[0]).toStrictEqual({
      endpoint: "player",
      requestId: "req-1",
      url: PLAYER_URL,
      requestJson: { videoId: "abc" },
      responseJson: { videoDetails: { videoId: "abc" } },
    });
  });

  it("emits a response without a body when the body is unavailable", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const onResponse = vi.fn<(event: NetworkResponseEvent) => void>();
    interceptor.onResponse(onResponse);
    interceptor.start();
    fake.setResponseBody(null);

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", NEXT_URL)
    );
    fake.emitMessage("Network.loadingFinished", { requestId: "req-1" });

    expect(onResponse).toHaveBeenCalledOnce();
    expect(onResponse.mock.calls[0]?.[0]?.responseJson).toBeUndefined();
  });

  it("refuses a response body over the size cap instead of parsing it", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onResponse = vi.fn<(event: NetworkResponseEvent) => void>();
    interceptor.onResponse(onResponse);
    interceptor.start();
    fake.setResponseBody(jsonBodyOfSize(MAX_RESPONSE_BODY_SIZE + 1));

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", PLAYER_URL, JSON.stringify({ videoId: "abc" }))
    );
    fake.emitMessage("Network.loadingFinished", { requestId: "req-1" });

    expect(onResponse).toHaveBeenCalledOnce();
    expect(onResponse.mock.calls[0]?.[0]?.responseJson).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      "[core] refusing oversized response body",
      {
        endpoint: "player",
        length: MAX_RESPONSE_BODY_SIZE + 1,
        limit: MAX_RESPONSE_BODY_SIZE,
      }
    );
  });

  it("parses a body that is exactly at the size cap", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onResponse = vi.fn<(event: NetworkResponseEvent) => void>();
    interceptor.onResponse(onResponse);
    interceptor.start();
    fake.setResponseBody(jsonBodyOfSize(MAX_RESPONSE_BODY_SIZE));

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", PLAYER_URL)
    );
    fake.emitMessage("Network.loadingFinished", { requestId: "req-1" });

    expect(onResponse.mock.calls[0]?.[0]?.responseJson).toBe(
      "x".repeat(MAX_RESPONSE_BODY_SIZE - 2)
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("counts unmatched InnerTube traffic as coverage without parsing it", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const onRequest = vi.fn<(...args: unknown[]) => unknown>();
    const onResponse = vi.fn<(...args: unknown[]) => unknown>();
    interceptor.onRequest(onRequest);
    interceptor.onResponse(onResponse);
    interceptor.start();

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("like-1", LIKE_URL, JSON.stringify({ target: {} }))
    );
    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", PLAYER_URL)
    );
    fake.emitMessage("Network.loadingFinished", { requestId: "like-1" });

    expect(onRequest).toHaveBeenCalledOnce();
    expect(onResponse).not.toHaveBeenCalled();

    const coverage = interceptor.getCoverage();

    expect(coverage.counts.player).toBe(1);
    expect(coverage.counts.other).toBe(1);
    expect(coverage.unmatchedYouTubeiRequests).toBe(1);
    expect(coverage.unmatchedYouTubeiPaths).toStrictEqual([
      "/youtubei/v1/like/like",
    ]);
  });

  it("ignores traffic that is not InnerTube", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const onRequest = vi.fn<(...args: unknown[]) => unknown>();
    interceptor.onRequest(onRequest);
    interceptor.start();

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("img-1", IMAGE_URL)
    );
    // Non-InnerTube POSTs are dropped before their bodies are parsed or any
    // pending-request state is allocated — malformed or megabyte-sized alike.
    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("img-2", IMAGE_URL, "{not json at all")
    );
    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent(
        "media-1",
        "https://googlevideo.com/videoplayback?id=abc",
        "x".repeat(2_000_000)
      )
    );
    fake.emitMessage("Network.loadingFinished", { requestId: "img-2" });
    fake.emitMessage("Network.loadingFailed", { requestId: "media-1" });

    expect(onRequest).not.toHaveBeenCalled();
    expect(fake.sentMethods()).not.toContain("Network.getResponseBody");

    const coverage = interceptor.getCoverage();

    expect(coverage.counts.other).toBe(0);
    expect(coverage.unmatchedYouTubeiRequests).toBe(0);
  });

  it("tolerates a failed request without leaking pending state", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const onResponse = vi.fn<(...args: unknown[]) => unknown>();
    interceptor.onResponse(onResponse);
    interceptor.start();

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", NEXT_URL)
    );
    fake.emitMessage("Network.loadingFailed", { requestId: "req-1" });
    fake.emitMessage("Network.loadingFinished", { requestId: "req-1" });

    expect(onResponse).not.toHaveBeenCalled();
  });

  it("re-attaches after a debugger detach on navigation", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    interceptor.start();

    fake.emitDetach("target navigated");

    expect(interceptor.isAttached()).toBe(false);

    interceptor.start();

    expect(fake.attachCalls()).toBe(2);

    const enables = fake
      .sentCommands()
      .filter((command) => command.method === "Network.enable");

    expect(enables).toHaveLength(2);

    for (const enable of enables) {
      expect(enable.params).toStrictEqual({
        maxPostDataSize: MAX_POST_DATA_SIZE,
        maxTotalBufferSize: MAX_TOTAL_BUFFER_SIZE,
        maxResourceBufferSize: MAX_RESOURCE_BUFFER_SIZE,
      });
    }
  });

  it("stays attached when Electron throws because it is already attached", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    fake.throwOnAttach();
    interceptor.start();
    interceptor.start();

    expect(fake.attachCalls()).toBe(1);
    expect(interceptor.isAttached()).toBe(true);
  });

  it("reports a failed attach and allows a retry", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    fake.failAttach(new Error("no target"));
    interceptor.start();

    expect(interceptor.isAttached()).toBe(false);
    expect(fake.sentMethods()).not.toContain("Network.enable");

    fake.failAttach(null);
    interceptor.start();

    expect(interceptor.isAttached()).toBe(true);
    expect(fake.sentMethods()).toContain("Network.enable");
  });

  it("stops idempotently and detaches once", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    interceptor.start();
    interceptor.stop();
    interceptor.stop();

    expect(fake.detachCalls()).toBe(1);
    expect(interceptor.isAttached()).toBe(false);
    expect(fake.sentMethods()).toStrictEqual([
      "Debugger.attach",
      "Network.enable",
    ]);
  });

  it("keeps other listeners on the shared debugger after stop", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const otherMessage = vi.fn<CdpMessageListener>();
    const otherDetach = vi.fn<CdpDetachListener>();
    fake.debugger.on("message", otherMessage);
    fake.debugger.on("detach", otherDetach);
    interceptor.start();
    interceptor.stop();

    fake.emitMessage("Network.loadingFinished", { requestId: "req-1" });
    fake.emitDetach("target closed");

    expect(otherMessage).toHaveBeenCalledOnce();
    expect(otherDetach).toHaveBeenCalledOnce();
  });

  it("unsubscribes handlers", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const onRequest = vi.fn<(...args: unknown[]) => unknown>();
    const unsubscribe = interceptor.onRequest(onRequest);
    interceptor.start();
    unsubscribe();

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", PLAYER_URL)
    );

    expect(onRequest).not.toHaveBeenCalled();
  });

  it("isolates a throwing request handler: the rest run and the message is not dropped", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const seen: string[] = [];
    const bomb = new Error("handler bomb");
    interceptor.onRequest(() => {
      throw bomb;
    });
    interceptor.onRequest((event) => seen.push(event.endpoint));
    interceptor.start();

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent(
        "hb-1",
        HEARTBEAT_URL,
        JSON.stringify({ videoId: "abc", sequenceNumber: 1 })
      )
    );

    expect(seen).toStrictEqual(["heartbeat"]);
    expect(errorSpy).toHaveBeenCalledWith("[core] network handler failed", {
      channel: "request",
      endpoint: "heartbeat",
      error: bomb,
    });
    // The pending request was still recorded, so its response can arrive.
    expect(fake.sentMethods()).not.toContain("Network.getResponseBody");
  });

  it("isolates a throwing response handler: the rest still see the response", () => {
    const fake = createFakeWebContents();
    const interceptor = createNetworkInterceptor(fake.webContents);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onResponse = vi.fn<(event: NetworkResponseEvent) => void>();
    interceptor.onResponse(() => {
      throw new Error("handler bomb");
    });
    interceptor.onResponse(onResponse);
    interceptor.start();
    fake.setResponseBody(JSON.stringify({ videoDetails: { videoId: "abc" } }));

    fake.emitMessage(
      "Network.requestWillBeSent",
      requestWillBeSent("req-1", PLAYER_URL, JSON.stringify({ videoId: "abc" }))
    );
    fake.emitMessage("Network.loadingFinished", { requestId: "req-1" });

    expect(onResponse).toHaveBeenCalledOnce();
    expect(onResponse.mock.calls[0]?.[0].endpoint).toBe("player");
  });
});
