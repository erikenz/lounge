import { describe, expect, it } from "vitest";

import {
  isYouTubeHomeUrl,
  isYouTubeUrl,
  YOUTUBE_ORIGIN,
} from "./youtube-origin";

describe(isYouTubeUrl, () => {
  it("accepts any URL on the watch origin and refuses lookalikes", () => {
    expect(isYouTubeUrl(YOUTUBE_ORIGIN)).toBe(true);
    expect(isYouTubeUrl(`${YOUTUBE_ORIGIN}/watch?v=1`)).toBe(true);
    expect(isYouTubeUrl("https://www.youtube.com.evil.test/")).toBe(false);
    expect(isYouTubeUrl("not a url")).toBe(false);
  });
});

describe(isYouTubeHomeUrl, () => {
  it("accepts only the root of the watch origin", () => {
    expect(isYouTubeHomeUrl(YOUTUBE_ORIGIN)).toBe(true);
    expect(isYouTubeHomeUrl(`${YOUTUBE_ORIGIN}/`)).toBe(true);
    expect(isYouTubeHomeUrl(`${YOUTUBE_ORIGIN}/?app=desktop`)).toBe(true);
    expect(isYouTubeHomeUrl(`${YOUTUBE_ORIGIN}/watch?v=1`)).toBe(false);
    expect(isYouTubeHomeUrl("https://music.youtube.com/")).toBe(false);
    expect(isYouTubeHomeUrl("https://www.youtube.com.evil.test/")).toBe(false);
    expect(isYouTubeHomeUrl("not a url")).toBe(false);
  });
});
