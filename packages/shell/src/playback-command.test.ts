import type { PlaybackCommand } from "@lounge/ipc";
import { describe, expect, it, vi } from "vitest";

import type { PlaybackCommandTarget } from "./playback-command";
import { applyPlaybackCommand } from "./playback-command";

/** A video element stand-in: just the standard properties we touch. */
const fakeVideo = (
  overrides: Partial<PlaybackCommandTarget> = {}
): PlaybackCommandTarget => ({
  currentTime: 12,
  duration: 254,
  playbackRate: 1,
  volume: 0.5,
  ...overrides,
});

const createWarn = () => vi.fn<(message: string) => void>();

describe(applyPlaybackCommand, () => {
  it("sets the standard volume property", () => {
    const video = fakeVideo();
    const warn = createWarn();

    applyPlaybackCommand(video, { type: "volume", value: 0.35 }, warn);

    expect(video.volume).toBe(0.35);
    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps volume inside the element's 0..1 range", () => {
    const video = fakeVideo({ volume: 0.5 });
    const warn = createWarn();

    applyPlaybackCommand(video, { type: "volume", value: 0 }, warn);

    expect(video.volume).toBe(0);

    applyPlaybackCommand(video, { type: "volume", value: 1 }, warn);

    expect(video.volume).toBe(1);
  });

  it("seeks to the requested position", () => {
    const video = fakeVideo();
    const warn = createWarn();

    applyPlaybackCommand(video, { seconds: 42.5, type: "seek" }, warn);

    expect(video.currentTime).toBe(42.5);
    expect(warn).not.toHaveBeenCalled();
  });

  it("clamps a seek to [0, duration]", () => {
    const video = fakeVideo();

    applyPlaybackCommand(video, { seconds: 900, type: "seek" }, createWarn());

    expect(video.currentTime).toBe(254);

    const short = fakeVideo({ duration: 30 });
    applyPlaybackCommand(short, { seconds: 120, type: "seek" }, createWarn());

    expect(short.currentTime).toBe(30);
  });

  it("clamps a seek to zero when the element has no usable duration", () => {
    const unknown = fakeVideo({ duration: Number.NaN });

    applyPlaybackCommand(unknown, { seconds: 30, type: "seek" }, createWarn());

    expect(unknown.currentTime).toBe(0);

    const live = fakeVideo({ duration: Number.POSITIVE_INFINITY });
    applyPlaybackCommand(live, { seconds: 30, type: "seek" }, createWarn());

    expect(live.currentTime).toBe(0);
  });

  it("sets the standard playbackRate property and clamps it", () => {
    const video = fakeVideo();
    const warn = createWarn();

    applyPlaybackCommand(video, { rate: 1.5, type: "speed" }, warn);

    expect(video.playbackRate).toBe(1.5);

    applyPlaybackCommand(video, { rate: 0.25, type: "speed" }, warn);

    expect(video.playbackRate).toBe(0.25);

    applyPlaybackCommand(video, { rate: 4, type: "speed" }, warn);

    expect(video.playbackRate).toBe(4);

    expect(warn).not.toHaveBeenCalled();
  });

  it("clamps a playback rate a malformed payload could still smuggle in", () => {
    const video = fakeVideo();

    applyPlaybackCommand(
      video,
      { rate: Number.POSITIVE_INFINITY, type: "speed" },
      createWarn()
    );

    expect(video.playbackRate).toBe(0.25);
  });

  it("requests picture-in-picture on the element itself", () => {
    const requestPictureInPicture = vi.fn<() => Promise<unknown>>(() =>
      Promise.resolve({})
    );
    const video = fakeVideo({ requestPictureInPicture });
    const warn = createWarn();

    applyPlaybackCommand(video, { type: "pip" }, warn);

    expect(requestPictureInPicture).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns instead of throwing when PiP is unavailable or refused", async () => {
    const unsupported = fakeVideo();
    const unsupportedWarn = createWarn();
    applyPlaybackCommand(unsupported, { type: "pip" }, unsupportedWarn);

    expect(unsupportedWarn).toHaveBeenCalledWith(
      "picture-in-picture is not available for this video element"
    );

    const refused = fakeVideo({
      requestPictureInPicture: () => Promise.reject(new Error("not visible")),
    });
    const refusedWarn = createWarn();
    applyPlaybackCommand(refused, { type: "pip" }, refusedWarn);
    await Promise.resolve();

    expect(refusedWarn).toHaveBeenCalledWith(
      "picture-in-picture was refused (hidden, already in PiP?)"
    );
  });

  it("does not simulate next/previous and reports that transport owns them", () => {
    for (const command of [
      { type: "next" },
      { type: "previous" },
    ] satisfies PlaybackCommand[]) {
      const video = fakeVideo({ currentTime: 42 });
      const warn = createWarn();

      applyPlaybackCommand(video, command, warn);

      expect(video.currentTime).toBe(42);
      expect(video.volume).toBe(0.5);
      expect(warn).toHaveBeenCalledWith(
        `playback command "${command.type}" is unused; transport owns it`
      );
    }
  });
});
