import type { PlaybackCommand } from "@lounge/ipc";
import { describe, expect, it, vi } from "vitest";

import type { PlaybackCommandTarget } from "./playback-command";
import { applyPlaybackCommand } from "./playback-command";

/** A video element stand-in: just the three standard properties we touch. */
const fakeVideo = (
  overrides: Partial<PlaybackCommandTarget> = {}
): PlaybackCommandTarget => ({
  currentTime: 12,
  duration: 254,
  volume: 0.5,
  ...overrides,
});

const createWarn = () => vi.fn<(message: string) => void>();

describe("applyPlaybackCommand", () => {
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

  it("does not simulate next/previous and reports the limitation", () => {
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
        `playback command "${command.type}" is not supported yet`
      );
    }
  });
});
