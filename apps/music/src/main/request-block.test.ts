import { describe, expect, it, vi } from "vitest";

import type { RequestListener, WebRequestLike } from "./request-block";
import {
  createRequestBlocker,
  decideRequest,
  matchBlockedPattern,
  patternToRegExp,
} from "./request-block";

/** A `session.webRequest` stand-in that records what got registered. */
const fakeWebRequest = () => {
  const registrations: (RequestListener | null)[] = [];
  const webRequest: WebRequestLike = {
    onBeforeRequest: (listener) => {
      registrations.push(listener);
    },
  };
  return { registrations, webRequest };
};

/** Runs the currently registered listener over one URL. */
const ask = (
  listener: RequestListener | null,
  url: string
): boolean | undefined => {
  if (listener === null) {
    return undefined;
  }
  let cancelled: boolean | undefined;
  listener({ url }, (response) => {
    cancelled = response.cancel;
  });
  return cancelled;
};

const PATTERN = "*://*.youtube.com/pagead/*";

describe("patternToRegExp", () => {
  it("matches a URL against an anchored Electron URL pattern", () => {
    const matcher = patternToRegExp(PATTERN);

    expect(matcher.test("https://music.youtube.com/pagead/ad.js")).toBe(true);
    expect(matcher.test("https://music.youtube.com/pagead/")).toBe(true);
  });

  it("does not match a different path, host or a partial suffix", () => {
    const matcher = patternToRegExp(PATTERN);

    expect(matcher.test("https://music.youtube.com/api/stats")).toBe(false);
    expect(matcher.test("https://example.com/pagead/ad.js")).toBe(false);
    expect(matcher.test("https://music.youtube.com/pageadx/ad.js")).toBe(false);
  });

  it("treats regex metacharacters in a pattern literally", () => {
    const matcher = patternToRegExp("https://example.com/a+b?c");

    expect(matcher.test("https://example.com/a+b?c")).toBe(true);
    // `.` and `+` must not act as regex syntax here.
    expect(matcher.test("https://exampleXcom/aab?c")).toBe(false);
  });
});

describe("matchBlockedPattern", () => {
  it("returns the first declared pattern that matches", () => {
    const patterns = ["*://*.example.com/*", PATTERN];

    expect(
      matchBlockedPattern("https://music.youtube.com/pagead/x", patterns)
    ).toBe(PATTERN);
    expect(
      matchBlockedPattern("https://music.youtube.com/api/stats", patterns)
    ).toBe(undefined);
  });
});

describe("decideRequest", () => {
  it("cancels a request matching any declared pattern", () => {
    expect(
      decideRequest("https://music.youtube.com/pagead/x", [PATTERN])
    ).toEqual({ blockedBy: PATTERN });
    expect(
      decideRequest("https://music.youtube.com/api/stats", [PATTERN])
    ).toEqual({});
  });
});

describe("createRequestBlocker", () => {
  it("cancels a matching request and lets everything else through", () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({ info: vi.fn(), webRequest });

    blocker.block(PATTERN);
    const listener = registrations.at(-1) ?? null;

    expect(ask(listener, "https://music.youtube.com/pagead/ad.js")).toBe(true);
    expect(ask(listener, "https://music.youtube.com/api/stats")).toBe(false);
    expect(blocker.blockedCounts().get(PATTERN)).toBe(1);
  });

  it("counts per pattern and logs only the first block of each", () => {
    const { registrations, webRequest } = fakeWebRequest();
    const info = vi.fn();
    const blocker = createRequestBlocker({ info, webRequest });

    blocker.block(PATTERN);
    const listener = registrations.at(-1) ?? null;
    ask(listener, "https://music.youtube.com/pagead/a.js");
    ask(listener, "https://music.youtube.com/pagead/b.js");

    expect(blocker.blockedCounts().get(PATTERN)).toBe(2);
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      `[lounge-music] blocking requests matching "${PATTERN}"`
    );
  });

  it("registers one listener per change and detaches when nothing is blocked", () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({ info: vi.fn(), webRequest });

    expect(registrations).toHaveLength(0);

    blocker.block(PATTERN);
    blocker.block("*://*.example.com/*");
    expect(registrations).toHaveLength(2);

    blocker.unblock(PATTERN);
    expect(registrations).toHaveLength(3);
    expect(blocker.patterns()).toEqual(["*://*.example.com/*"]);

    blocker.unblock("*://*.example.com/*");
    expect(registrations.at(-1)).toBeNull();
    expect(blocker.patterns()).toEqual([]);
  });

  it("keeps a blocked pattern until it is unblocked", () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({ info: vi.fn(), webRequest });

    blocker.block(PATTERN);
    blocker.block(PATTERN);

    expect(blocker.patterns()).toEqual([PATTERN]);
    expect(
      ask(registrations.at(-1) ?? null, "https://music.youtube.com/pagead/x")
    ).toBe(true);
  });

  it("detaches on dispose, so a disposed runtime blocks nothing", () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({ info: vi.fn(), webRequest });

    blocker.block(PATTERN);
    blocker.dispose();

    expect(registrations.at(-1)).toBeNull();
    expect(blocker.patterns()).toEqual([]);
  });
});
