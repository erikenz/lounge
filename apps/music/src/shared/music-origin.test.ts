import { describe, expect, it } from "vitest";

import { isMusicHomeUrl, isMusicUrl, MUSIC_ORIGIN } from "./music-origin";

/**
 * The rule every navigation, targeting and sender decision keys on. It is tested
 * on its own because a lookalike host passing here would pass everywhere.
 */
describe(isMusicUrl, () => {
  it("accepts any URL on the music origin", () => {
    for (const url of [
      MUSIC_ORIGIN,
      "https://music.youtube.com/watch?v=1&list=RD",
      "https://music.youtube.com/",
    ]) {
      expect(isMusicUrl(url)).toBe(true);
    }
  });

  it("refuses a lookalike origin that merely starts with the music one", () => {
    for (const url of [
      "https://music.youtube.com.evil.test/watch?v=1",
      "https://music.youtube.com.evil.test/",
      "https://music.youtube.co/",
      "https://evil.test/https://music.youtube.com/",
    ]) {
      expect(isMusicUrl(url)).toBe(false);
    }
  });

  it("refuses other schemes, hosts and unparseable URLs", () => {
    for (const url of [
      "",
      "about:blank",
      "not a url",
      "http://music.youtube.com/watch?v=1",
      "https://music.youtube.com:8443/watch?v=1",
      "https://www.youtube.com/watch?v=1",
      "file:///app/out/renderer/debug/index.html",
      "data:text/html,panel",
    ]) {
      expect(isMusicUrl(url)).toBe(false);
    }
  });
});

describe(isMusicHomeUrl, () => {
  it("accepts only the root of the music origin", () => {
    expect(isMusicHomeUrl(MUSIC_ORIGIN)).toBe(true);
    expect(isMusicHomeUrl(`${MUSIC_ORIGIN}/`)).toBe(true);
    expect(isMusicHomeUrl(`${MUSIC_ORIGIN}/?utm_source=app`)).toBe(true);
    expect(isMusicHomeUrl(`${MUSIC_ORIGIN}/watch?v=1`)).toBe(false);
    expect(isMusicHomeUrl("https://www.youtube.com/")).toBe(false);
    expect(isMusicHomeUrl("https://music.youtube.com.evil.test/")).toBe(false);
    expect(isMusicHomeUrl("not a url")).toBe(false);
  });
});
