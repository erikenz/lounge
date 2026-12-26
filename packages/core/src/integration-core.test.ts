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
  it("stays off the wire with intercept: false while the store stays live", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
      intercept: false,
    });

    // No debugger attach: the external client owns the CDP target.
    expect(fake.attachCalls()).toBe(0);
    expect(core.interceptor.isAttached()).toBe(false);

    // InnerTube traffic arrives through the wire the core is not reading.
    deliver(fake, "player-1", PLAYER_URL, basicPlayer);

    // Video events still reach the store: the dormant core keeps every
    // subscriber (plugins, MPRIS, the volume loop) alive.
    video.emit({ type: "play", at: 0, currentTime: 5, freshStart: true });

    expect(core.store.get().playback.paused).toBe(false);

    // A retarget and a stop must not attempt a detach either.
    core.retarget(fake.webContents);
    core.stop();

    expect(fake.detachCalls()).toBe(0);
  });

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
    expect(state.playability).toStrictEqual({ status: "OK", reason: null });

    const { lyrics } = state;

    expect(lyrics?.kind).toBe("timed");
    expect(lyrics?.kind === "timed" ? lyrics.lines : []).toHaveLength(3);
    expect(state.playback.paused).toBe(false);
    expect(state.videoHookHealth).toStrictEqual({
      hooked: true,
      lastEventAt: 1500,
    });
  });

  it("ingests the embedded initial player response from a watch page", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });

    core.ingestInitialPlayer(basicPlayer, "dQw4w9WgXcQ");

    expect(core.store.get().track).toMatchObject({
      author: "Example Artist 1",
      title: "Sample Song 1",
      videoId: "dQw4w9WgXcQ",
    });

    const mismatch = createIntegrationCore({
      webContentsLike: createFakeWebContents().webContents,
      videoEvents: createVideoSource().source,
    });
    mismatch.ingestInitialPlayer(basicPlayer, "kXYiU_JCYtU");

    expect(mismatch.store.get().track).toBeNull();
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

  it("commits a video event's effects as one store write", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });
    const notifications: unknown[] = [];
    core.store.subscribe((state) => {
      notifications.push(state);
    });

    // A `timeupdate` resolves both a `hook-health` effect (every event stamps
    // it) and a `playback` effect. One event, one notification, both slices.
    video.emit({ type: "timeupdate", at: 4000, currentTime: 5 });

    expect(notifications).toHaveLength(1);

    const state = core.store.get();

    expect(state.playback.currentTime).toBe(5);
    expect(state.videoHookHealth).toStrictEqual({
      hooked: true,
      lastEventAt: 4000,
    });
  });

  it("stays silent when a batch changes nothing", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });
    const notifications: unknown[] = [];
    core.store.subscribe((state) => {
      notifications.push(state);
    });

    video.emit({ type: "timeupdate", at: 4000, currentTime: 5 });

    expect(notifications).toHaveLength(1);

    // The identical event twice: the second batch folds to the committed
    // state and the store's own no-op keeps it silent.
    video.emit({ type: "timeupdate", at: 4000, currentTime: 5 });

    expect(notifications).toHaveLength(1);
    expect(core.store.get().videoHookHealth.lastEventAt).toBe(4000);
  });

  it("retargets onto a fresh page and keeps the store live", () => {
    const fake = createFakeWebContents();
    const video = createVideoSource();
    const core = createIntegrationCore({
      webContentsLike: fake.webContents,
      videoEvents: video.source,
    });

    deliver(fake, "player-1", PLAYER_URL, basicPlayer);
    deliver(fake, "next-1", NEXT_URL, initialNext);
    const before = core.store.get();

    expect(before.track?.videoId).toBe("dQw4w9WgXcQ");

    // The app replaces the window: the interceptor follows, the store does
    // not — it is what the plugin runtime, MPRIS and the volume loop hold.
    const next = createFakeWebContents();
    core.retarget(next.webContents);

    expect(fake.detachCalls()).toBe(1);
    expect(next.attachCalls()).toBe(1);
    expect(core.store.get()).toBe(before);

    // Facts from the new page land in the same store: the same resolve
    // sequence that switches a track on first load switches it here.
    deliver(next, "player-2", PLAYER_URL, {
      videoDetails: {
        videoId: "kXYiU_JCYtU",
        title: "Sample Song 2",
        author: "Example Artist 2",
        lengthSeconds: 185,
      },
    });
    video.emit({ type: "play", at: 5000, currentTime: 0, freshStart: true });
    video.emit({ type: "loadedmetadata", at: 5100, duration: 185 });

    expect(core.store.get().track?.videoId).toBe("kXYiU_JCYtU");

    // And stop detaches from the retargeted page, not the dead one.
    core.stop();

    expect(next.detachCalls()).toBe(1);
  });
});
