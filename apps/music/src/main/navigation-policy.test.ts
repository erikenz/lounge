import { describe, expect, it } from "vitest";

import { mayNavigate } from "./navigation-policy";

const MUSIC = "https://music.youtube.com/watch?v=1";
const MUSIC_HOME = "https://music.youtube.com/";
const SIGN_IN =
  "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com";
const SIGN_IN_STEP = "https://accounts.youtube.com/accounts/SetSID";
const CONSENT =
  "https://consent.youtube.com/m?continue=https%3A%2F%2Fmusic.youtube.com";
const ELSEWHERE = "https://evil.test/";

/**
 * The transition table, which is the whole of the app's navigation boundary.
 * Rows are the document the window shows, columns the document it would move to.
 */
describe("mayNavigate", () => {
  it("lets the sign-in flow start from the music page", () => {
    expect(mayNavigate(MUSIC, SIGN_IN)).toBe(true);
    expect(mayNavigate(MUSIC, SIGN_IN_STEP)).toBe(true);
    expect(mayNavigate(MUSIC, CONSENT)).toBe(true);
  });

  it("keeps the music page inside the music origin", () => {
    expect(mayNavigate(MUSIC, MUSIC_HOME)).toBe(true);
  });

  it("lets the sign-in flow move between Google's own pages", () => {
    expect(mayNavigate(SIGN_IN, SIGN_IN_STEP)).toBe(true);
    expect(mayNavigate(SIGN_IN_STEP, CONSENT)).toBe(true);
    expect(mayNavigate(CONSENT, SIGN_IN)).toBe(true);
  });

  it("lets the sign-in flow come back to the music page", () => {
    expect(mayNavigate(SIGN_IN, MUSIC)).toBe(true);
    expect(mayNavigate(SIGN_IN, MUSIC_HOME)).toBe(true);
    expect(mayNavigate(CONSENT, MUSIC)).toBe(true);
  });

  it("refuses every navigation to a foreign document", () => {
    for (const current of [MUSIC, SIGN_IN, SIGN_IN_STEP, CONSENT]) {
      expect(mayNavigate(current, ELSEWHERE)).toBe(false);
      expect(
        mayNavigate(current, "https://accounts.google.com.evil.test/")
      ).toBe(false);
      expect(mayNavigate(current, "https://music.youtube.com.evil.test/")).toBe(
        false
      );
      expect(mayNavigate(current, "about:blank")).toBe(false);
    }
  });

  it("only reaches the music page from a window that is not on one of the two origins", () => {
    for (const current of ["", "about:blank", "not a url", ELSEWHERE]) {
      expect(mayNavigate(current, MUSIC)).toBe(true);
      expect(mayNavigate(current, SIGN_IN)).toBe(false);
    }
  });
});
