import { describe, expect, it } from "vitest";

import { isSignInUrl, SIGN_IN_ORIGINS } from "./sign-in-origin";

/**
 * The exception to the "music page only" rule. A lookalike host passing here
 * would put an arbitrary document in the music window, so the rule is tested on
 * its own — and the allowlist is pinned, because a silent addition would be a
 * silent loosening of the navigation boundary.
 */
describe(isSignInUrl, () => {
  it("accepts the documented sign-in origins and nothing else", () => {
    expect([...SIGN_IN_ORIGINS]).toStrictEqual([
      "https://accounts.google.com",
      "https://accounts.youtube.com",
      "https://consent.google.com",
      "https://consent.youtube.com",
    ]);
  });

  it("accepts any URL on a sign-in origin", () => {
    for (const url of [
      "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com",
      "https://accounts.google.com/",
      "https://consent.youtube.com/m?continue=https%3A%2F%2Fmusic.youtube.com",
      "https://accounts.youtube.com/accounts/SetSID",
    ]) {
      expect(isSignInUrl(url)).toBe(true);
    }
  });

  it("accepts YouTube's own sign-in hand-off page, and only that path", () => {
    expect(
      isSignInUrl(
        "https://www.youtube.com/signin?action_handle_signin=true&next=https%3A%2F%2Fmusic.youtube.com%2F"
      )
    ).toBe(true);

    for (const url of [
      "https://www.youtube.com/",
      "https://www.youtube.com/watch?v=1",
      "https://www.youtube.com/signin/../watch?v=1",
      "https://m.youtube.com/signin",
    ]) {
      expect(isSignInUrl(url)).toBe(false);
    }
  });

  it("refuses a lookalike origin that merely starts with a sign-in one", () => {
    for (const url of [
      "https://accounts.google.com.evil.test/ServiceLogin",
      "https://accounts.google.co/ServiceLogin",
      "https://consent.youtube.com.evil.test/m",
      "https://evil.test/https://accounts.google.com/",
    ]) {
      expect(isSignInUrl(url)).toBe(false);
    }
  });

  it("refuses other schemes, ports, hosts and unparseable URLs", () => {
    for (const url of [
      "",
      "about:blank",
      "not a url",
      "http://accounts.google.com/ServiceLogin",
      "https://accounts.google.com:8443/ServiceLogin",
      "https://myaccount.google.com/",
      "https://music.youtube.com/",
      "file:///app/out/renderer/debug/index.html",
    ]) {
      expect(isSignInUrl(url)).toBe(false);
    }
  });
});
