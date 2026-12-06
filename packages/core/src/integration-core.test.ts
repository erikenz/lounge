import { describe, expect, it } from "vitest";

import timedLyrics from "../fixtures/browse-lyrics-timed.json";
import initialNext from "../fixtures/next-initial.json";
import basicPlayer from "../fixtures/player-basic.json";
import { createIntegrationCore } from "./integration-core";
import type { VideoEventPayload } from "./resolve/resolver";
import { createFakeWebContents } from "./test-support/fake-web-contents";

const PLAYER_URL =
  "https://music.youtube.com/youtubei/v1/player?prettyPrint=false";
const NEXT_URL = "https://music.youtube.com/youtubei/v1/next?prettyPrint=false";
const BROWSE_URL =
  "https://music.youtube.com/youtubei/v1/browse?prettyPrint=false";

const createVideoSource = () => {
  let handler: ((event: VideoEventPayload) => void) | null = null;
  return {
    source: {
      subscribe: (next: (event: VideoEventPayload) => void) => {
        handler = next;
        return () => {
          handler = null;
        };
      },
    },
    emit: (event: VideoEventPayload) => {
      handler?.(event);
    },
    hasSubscriber: () => handler !== null,
  };
};

const deliver = (
  fake: ReturnType<typeof createFakeWebContents>,
  requestId: string,
  url: string,
  payload: unknown
) => {
  fake.setResponseBody(JSON.stringify(payload));
  fake.emitMessage("Network.requestWillBeSent", {
    requestId,
    request: { url, method: "POST" },
  });
  fake.emitMessage("Network.loadingFinished", { requestId });
};

describe("integration core", () => {
  it("wires network facts and video events into one snapshot", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });

    deliver(fake, "player-1", PLAYER_URL, basicPlayer);
    deliver(fake, "next-1", NEXT_URL, initialNext);
    deliver(fake, "browse-1", BROWSE_URL, timedLyrics);
    video.emit({ type: "play", at: 1500, currentTime: 0, freshStart: true });

    const state = core.store.get();
    expect(state.track?.videoId).toBe("dQw4w9WgXcQ");
    expect(state.track?.title).toBe("Sample Song 1");
    expect(state.queue).toHaveLength(3);
    expect(state.playability).toEqual({ status: "OK", reason: null });
    const { lyrics } = state;
    expect(lyrics?.kind).toBe("timed");
    expect(lyrics?.kind === "timed" ? lyrics.lines : []).toHaveLength(3);
    expect(state.playback.paused).toBe(false);
    expect(state.videoHookHealth).toEqual({
      hooked: true,
      lastEventAt: 1500,
    });
  });

  it("switches tracks when the video element duration matches a new fact", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });

    deliver(fake, "player-1", PLAYER_URL, basicPlayer);
    deliver(fake, "next-1", NEXT_URL, initialNext);
    expect(core.store.get().track?.videoId).toBe("dQw4w9WgXcQ");

    deliver(fake, "player-2", PLAYER_URL, {
      videoDetails: {
        videoId: "kXYiU_JCYtU",
        title: "Sample Song 2",
        author: "Example Artist 2",
        lengthSeconds: 185,
      },
    });
    video.emit({ type: "play", at: 2000, currentTime: 0, freshStart: true });
    expect(core.store.get().track?.videoId).toBe("dQw4w9WgXcQ");

    video.emit({ type: "loadedmetadata", at: 2100, duration: 185 });
    expect(core.store.get().track?.videoId).toBe("kXYiU_JCYtU");
    expect(core.store.get().lyrics).toBeNull();
  });

  it("stops idempotently and ignores events afterwards", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });

    expect(video.hasSubscriber()).toBe(true);
    core.stop();
    core.stop();

    expect(video.hasSubscriber()).toBe(false);
    expect(fake.detachCalls()).toBe(1);

    const before = core.store.get();
    video.emit({ type: "play", at: 3000, currentTime: 0, freshStart: true });
    deliver(fake, "player-1", PLAYER_URL, basicPlayer);

    expect(core.store.get()).toBe(before);
  });

  it("re-attaches the debugger from video events after a navigation detach", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });

    fake.emitDetach("navigation");
    video.emit({ type: "timeupdate", at: 4000, currentTime: 5 });

    expect(fake.attachCalls()).toBe(2);
    expect(core.interceptor.isAttached()).toBe(true);
  });
});
