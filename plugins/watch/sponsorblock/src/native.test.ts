import { setTimeout as delay } from "node:timers/promises";

import { createLoungeStore } from "@lounge/core";
import { describe, expect, it, vi } from "vitest";

import { fetchSegments, startNativeSkipper } from "./native";

const segmentsResponse = [
  { segment: [10, 20], category: "sponsor" },
  { segment: [15, 25], category: "sponsor" },
  { segment: [40, 45], category: "intro" },
];

const fakeFetch = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(() =>
    Promise.resolve(
      status === 200 ? Response.json(body) : new Response(null, { status })
    )
  );

const asUrl = (value: unknown): URL => {
  if (!(value instanceof URL)) {
    throw new TypeError("expected a URL");
  }
  return value;
};

describe(fetchSegments, () => {
  it("requests the skipSegments endpoint and merges the returned segments", async () => {
    const fetchMock = fakeFetch(segmentsResponse);
    const segments = await fetchSegments({
      apiURL: "https://sponsor.ajay.app",
      categories: ["sponsor", "intro"],
      fetchImpl: fetchMock,
      videoId: "dQw4w9WgXcQ",
    });

    expect(segments).toStrictEqual([
      [10, 25],
      [40, 45],
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();

    const [firstCall] = fetchMock.mock.calls;
    const [requested] = firstCall ?? [];

    expect(requested).toBeInstanceOf(URL);

    const url = asUrl(requested);

    expect(url.pathname).toBe("/api/skipSegments");
    expect(url.searchParams.get("videoID")).toBe("dQw4w9WgXcQ");
    expect(url.searchParams.get("categories")).toBe(
      JSON.stringify(["sponsor", "intro"])
    );
  });

  it("treats 404 and malformed answers as no segments", async () => {
    await expect(
      fetchSegments({
        apiURL: "https://sponsor.ajay.app",
        categories: ["sponsor"],
        fetchImpl: fakeFetch(null, 404),
        videoId: "dQw4w9WgXcQ",
      })
    ).resolves.toStrictEqual([]);
    await expect(
      fetchSegments({
        apiURL: "https://sponsor.ajay.app",
        categories: ["sponsor"],
        fetchImpl: fakeFetch({ nope: true }),
        videoId: "dQw4w9WgXcQ",
      })
    ).resolves.toStrictEqual([]);
  });
});

describe(startNativeSkipper, () => {
  it("seeks past a segment while playing and stays off when paused", async () => {
    const stateStore = createLoungeStore();
    const seek = vi.fn<(...args: unknown[]) => unknown>();
    const stop = startNativeSkipper({
      apiURL: "https://sponsor.ajay.app",
      categories: ["sponsor"],
      fetchImpl: fakeFetch(segmentsResponse),
      now: () => 1_000_000,
      playback: { enterPip: () => null, seek, setSpeed: () => null },
      stateStore,
    });
    const track = {
      author: "Author",
      lengthSeconds: 60,
      thumbnails: [],
      title: "Video",
      videoId: "dQw4w9WgXcQ",
    };
    stateStore.update({
      playback: {
        currentTime: 12,
        duration: 60,
        paused: true,
        volume: 1,
      },
      track,
    });
    await delay(0);

    expect(seek).not.toHaveBeenCalled();

    stateStore.update({
      playback: {
        currentTime: 12,
        duration: 60,
        paused: false,
        volume: 1,
      },
    });
    await vi.waitFor(() => {
      expect(seek).toHaveBeenCalledWith(25);
    });

    // The same segment is not sought again inside the echo window.
    stateStore.update({
      playback: {
        currentTime: 13,
        duration: 60,
        paused: false,
        volume: 1,
      },
    });

    expect(seek).toHaveBeenCalledOnce();

    stop();
  });

  it("logs and returns an inert disposer when the playback seam cannot seek", () => {
    const stateStore = createLoungeStore();
    const warn = vi.fn<(...args: unknown[]) => unknown>();
    const stop = startNativeSkipper({
      apiURL: "https://sponsor.ajay.app",
      categories: ["sponsor"],
      playback: { enterPip: () => null, setSpeed: () => null },
      stateStore,
      warn,
    });

    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cannot seek"));
    expect(() => {
      stop();
    }).not.toThrow();
  });
});
