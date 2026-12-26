import type { LoungeState, Track } from "@lounge/core";
import { createInitialState } from "@lounge/core";
import { describe, expect, it } from "vitest";

import {
  clampLevel,
  fromMicros,
  largestThumbnailUrl,
  MPRIS_NO_TRACK_PATH,
  MPRIS_TRACK_PATH,
  toMicros,
  toMprisProperties,
} from "./mpris-mapping";

/**
 * The MPRIS layer's whole value mapping is asserted here; the D-Bus interfaces
 * themselves are only glue (an exported interface whose getters call these
 * functions), which is why nothing below needs a session bus.
 */

const track: Track = {
  author: "Some Artist",
  lengthSeconds: 213.5,
  thumbnails: [
    { height: 60, url: "https://lh3.example.test/small", width: 60 },
    // Protocol-relative, as YouTube Music actually sends it.
    { height: 544, url: "//lh3.example.test/large", width: 544 },
    { height: 120, url: "https://lh3.example.test/medium", width: 120 },
  ],
  title: "A Song",
  videoId: "abc123",
};

interface StateOptions {
  readonly currentTime?: number;
  readonly duration?: number;
  readonly paused?: boolean;
  readonly track?: Track | null;
  readonly volume?: number;
}

const buildState = (options: StateOptions = {}): LoungeState => {
  const base = createInitialState();
  return {
    ...base,
    playback: {
      currentTime: options.currentTime ?? base.playback.currentTime,
      duration: options.duration ?? base.playback.duration,
      paused: options.paused ?? base.playback.paused,
      volume: options.volume ?? base.playback.volume,
    },
    track: options.track === undefined ? base.track : options.track,
  };
};

describe("toMicros / fromMicros", () => {
  it("converts seconds to microseconds and back", () => {
    expect(toMicros(1.5)).toBe(1_500_000);
    expect(toMicros(213.5)).toBe(213_500_000);
    expect(fromMicros(1_500_000)).toBe(1.5);
  });

  it("accepts the bigint a D-Bus int64 arrives as", () => {
    expect(fromMicros(1_500_000n)).toBe(1.5);
    // A relative offset keeps its sign: that is a rewind.
    expect(fromMicros(-2_000_000n)).toBe(-2);
  });

  it("treats a non-finite value as zero", () => {
    expect(toMicros(Number.NaN)).toBe(0);
    expect(toMicros(-4)).toBe(0);
    expect(fromMicros(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe(clampLevel, () => {
  it("keeps a level inside the element's 0..1 range", () => {
    expect(clampLevel(0.35)).toBe(0.35);
    expect(clampLevel(1.5)).toBe(1);
    expect(clampLevel(-0.2)).toBe(0);
    expect(clampLevel(Number.NaN)).toBe(0);
  });
});

describe(largestThumbnailUrl, () => {
  it("takes the biggest frame and makes it absolute", () => {
    expect(largestThumbnailUrl(track)).toBe("https://lh3.example.test/large");
  });

  it("ignores a candidate that is not an http(s) URL", () => {
    const odd: Track = {
      ...track,
      thumbnails: [
        { height: 9, url: "https://lh3.example.test/kept", width: 9 },
        { height: 999, url: "data:image/png;base64,AAAA", width: 999 },
      ],
    };

    expect(largestThumbnailUrl(odd)).toBe("https://lh3.example.test/kept");
  });

  it("is null without a track or without a usable thumbnail", () => {
    expect(largestThumbnailUrl(null)).toBeNull();
    expect(largestThumbnailUrl({ ...track, thumbnails: [] })).toBeNull();
  });
});

describe(toMprisProperties, () => {
  it("reports the paused flag as the MPRIS playback status", () => {
    expect(
      toMprisProperties(buildState({ paused: true }), true).playbackStatus
    ).toBe("Paused");
    expect(
      toMprisProperties(buildState({ paused: false }), true).playbackStatus
    ).toBe("Playing");
  });

  it("maps a track to xesam/mpris metadata with microsecond length", () => {
    const { metadata } = toMprisProperties(buildState({ track }), true);

    expect(metadata).toStrictEqual({
      artUrl: "https://lh3.example.test/large",
      artists: ["Some Artist"],
      lengthMicros: 213_500_000,
      title: "A Song",
      trackId: MPRIS_TRACK_PATH,
    });
  });

  it("sends empty metadata when no track is loaded", () => {
    const { metadata } = toMprisProperties(buildState({ track: null }), true);

    expect(metadata).toStrictEqual({
      artUrl: null,
      artists: [],
      lengthMicros: 0,
      title: "",
      trackId: MPRIS_NO_TRACK_PATH,
    });
  });

  it("omits an artist the page reported as blank", () => {
    const anonymous: Track = { ...track, author: "   " };

    expect(
      toMprisProperties(buildState({ track: anonymous }), true).metadata.artists
    ).toStrictEqual([]);
  });

  it("converts the position to microseconds", () => {
    expect(
      toMprisProperties(buildState({ currentTime: 42.5 }), true).positionMicros
    ).toBe(42_500_000);
    expect(
      toMprisProperties(buildState({ currentTime: Number.NaN }), true)
        .positionMicros
    ).toBe(0);
  });

  it("clamps the volume the store carries", () => {
    expect(toMprisProperties(buildState({ volume: 2 }), true).volume).toBe(1);
    expect(toMprisProperties(buildState({ volume: -1 }), true).volume).toBe(0);
    expect(toMprisProperties(buildState({ volume: 0.42 }), true).volume).toBe(
      0.42
    );
  });

  it("claims no command capability while no music window would receive one", () => {
    const { capabilities } = toMprisProperties(
      buildState({ duration: 200, track }),
      false
    );

    expect(capabilities).toStrictEqual({
      canGoNext: false,
      canGoPrevious: false,
      canPause: false,
      canPlay: false,
      canSeek: false,
    });
  });

  it("claims seek only when there is something to seek in", () => {
    expect(
      toMprisProperties(buildState({ duration: 200, track }), true).capabilities
    ).toStrictEqual({
      canGoNext: true,
      canGoPrevious: true,
      canPause: true,
      canPlay: true,
      canSeek: true,
    });
    expect(
      toMprisProperties(buildState({ duration: 0, track }), true).capabilities
        .canSeek
    ).toBe(false);
  });
});
