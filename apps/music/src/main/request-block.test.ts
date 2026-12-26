import { describe, expect, it, vi } from "vitest";

import type { RequestListener, WebRequestLike } from "./request-block";
import {
  createRequestBlocker,
  decideRequest,
  matchBlockedPattern,
  patternToRegExp,
} from "./request-block";

/** One `onBeforeRequest` registration, as Electron would receive it. */
interface Registration {
  readonly filter: { readonly urls: readonly string[] } | null;
  readonly listener: RequestListener | null;
}

/** A `session.webRequest` stand-in that records what got registered. */
const fakeWebRequest = () => {
  const registrations: Registration[] = [];
  const webRequest: WebRequestLike = {
    onBeforeRequest: (filter, listener) => {
      registrations.push({ filter, listener: listener ?? null });
    },
  };
  return { registrations, webRequest };
};

/**
 * A coalesced registration only runs in a microtask; drain it.
 *
 * Microtasks run before the next task, so one await is enough — the same
 * guarantee that keeps a declared pattern registered before any request can
 * depend on it.
 */
const flushSync = async (): Promise<void> => {
  await Promise.resolve();
};

/** The registration at `index`; a test that indexes past the calls is broken. */
const registrationAt = (
  registrations: readonly Registration[],
  index: number
): Registration => {
  const found = registrations[index];
  if (found === undefined) {
    throw new Error(`no registration at index ${index}`);
  }
  return found;
};

/** The newest registration. */
const lastRegistration = (
  registrations: readonly Registration[]
): Registration => registrationAt(registrations, registrations.length - 1);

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
const TELEMETRY_PATTERN = "*://*.youtube.com/youtubei/v1/log_event*";
const GTM_PATTERN = "*://www.googletagmanager.com/*";

describe(patternToRegExp, () => {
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

describe(matchBlockedPattern, () => {
  it("returns the first declared pattern that matches", () => {
    const patterns = ["*://*.example.com/*", PATTERN];

    expect(
      matchBlockedPattern("https://music.youtube.com/pagead/x", patterns)
    ).toBe(PATTERN);
    expect(
      matchBlockedPattern("https://music.youtube.com/api/stats", patterns)
    ).toBeUndefined();
  });
});

describe(decideRequest, () => {
  it("cancels a request matching any declared pattern", () => {
    expect(
      decideRequest("https://music.youtube.com/pagead/x", [PATTERN])
    ).toStrictEqual({ blockedBy: PATTERN });
    expect(
      decideRequest("https://music.youtube.com/api/stats", [PATTERN])
    ).toStrictEqual({});
  });
});

describe(createRequestBlocker, () => {
  it("registers the native `{ urls }` filter with the active pattern set", async () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({
      info: vi.fn<(...args: unknown[]) => unknown>(),
      webRequest,
    });

    blocker.block(PATTERN);
    blocker.block(GTM_PATTERN);
    await flushSync();

    expect(registrations).toHaveLength(1);

    const { filter, listener } = registrationAt(registrations, 0);

    expect(filter).toStrictEqual({ urls: [PATTERN, GTM_PATTERN] });
    // The listener still decides: a matching URL is cancelled, anything that
    // Chromium nevertheless let through is not.
    expect(ask(listener, "https://music.youtube.com/pagead/ad.js")).toBe(true);
    expect(ask(listener, "https://www.googletagmanager.com/gtm.js")).toBe(true);
    expect(ask(listener, "https://music.youtube.com/api/stats")).toBe(false);
  });

  it("detaches with `null` once nothing is blocked", async () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({
      info: vi.fn<(...args: unknown[]) => unknown>(),
      webRequest,
    });

    blocker.block(PATTERN);
    await flushSync();

    expect(registrations.at(-1)?.filter).toStrictEqual({ urls: [PATTERN] });

    blocker.unblock(PATTERN);
    await flushSync();

    expect(registrations.at(-1)).toStrictEqual({
      filter: null,
      listener: null,
    });

    blocker.block(PATTERN);
    await flushSync();
    blocker.dispose();
    await flushSync();

    expect(registrations.at(-1)).toStrictEqual({
      filter: null,
      listener: null,
    });
  });

  it("registers the native filter once for a whole batch of declarations", async () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({
      info: vi.fn<(...args: unknown[]) => unknown>(),
      webRequest,
    });

    // Enabling a plugin declares N patterns in one task; the session must see
    // one registration with the full set, not N.
    for (const pattern of [PATTERN, GTM_PATTERN, TELEMETRY_PATTERN]) {
      blocker.block(pattern);
    }
    await flushSync();

    expect(registrations).toHaveLength(1);
    expect(registrations[0]?.filter).toStrictEqual({
      urls: [PATTERN, GTM_PATTERN, TELEMETRY_PATTERN],
    });
  });

  it("coalesces add+remove within one task into a single net registration", async () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({
      info: vi.fn<(...args: unknown[]) => unknown>(),
      webRequest,
    });

    blocker.block(PATTERN);
    blocker.block(TELEMETRY_PATTERN);
    blocker.unblock(TELEMETRY_PATTERN);
    await flushSync();

    expect(registrations).toHaveLength(1);
    expect(registrations[0]?.filter).toStrictEqual({ urls: [PATTERN] });
  });

  it("re-registers with the updated set on add and remove", async () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({
      info: vi.fn<(...args: unknown[]) => unknown>(),
      webRequest,
    });

    // The telemetry toggle: one pattern added on, removed off.
    blocker.block(PATTERN);
    await flushSync();
    blocker.block(TELEMETRY_PATTERN);
    await flushSync();

    expect(registrations).toHaveLength(2);
    expect(registrations.at(-1)?.filter).toStrictEqual({
      urls: [PATTERN, TELEMETRY_PATTERN],
    });

    blocker.unblock(TELEMETRY_PATTERN);
    await flushSync();

    expect(registrations).toHaveLength(3);
    expect(registrations.at(-1)?.filter).toStrictEqual({ urls: [PATTERN] });
    expect(blocker.patterns()).toStrictEqual([PATTERN]);
  });

  it("counts per pattern and logs only the first block of each", async () => {
    const { registrations, webRequest } = fakeWebRequest();
    const info = vi.fn<(...args: unknown[]) => unknown>();
    const blocker = createRequestBlocker({ info, webRequest });

    blocker.block(PATTERN);
    blocker.block(GTM_PATTERN);
    await flushSync();
    const { listener } = lastRegistration(registrations);

    ask(listener, "https://music.youtube.com/pagead/a.js");
    ask(listener, "https://music.youtube.com/pagead/b.js");
    ask(listener, "https://www.googletagmanager.com/gtm.js");

    expect(blocker.blockedCounts().get(PATTERN)).toBe(2);
    expect(blocker.blockedCounts().get(GTM_PATTERN)).toBe(1);
    expect(info).toHaveBeenCalledTimes(2);
    expect(info).toHaveBeenNthCalledWith(
      1,
      `[lounge-music] blocking requests matching "${PATTERN}"`
    );
    expect(info).toHaveBeenNthCalledWith(
      2,
      `[lounge-music] blocking requests matching "${GTM_PATTERN}"`
    );
  });

  it("keeps a blocked pattern until it is unblocked", async () => {
    const { registrations, webRequest } = fakeWebRequest();
    const blocker = createRequestBlocker({
      info: vi.fn<(...args: unknown[]) => unknown>(),
      webRequest,
    });

    blocker.block(PATTERN);
    blocker.block(PATTERN);
    await flushSync();

    expect(blocker.patterns()).toStrictEqual([PATTERN]);
    expect(registrations.at(-1)?.filter).toStrictEqual({ urls: [PATTERN] });

    const { listener } = lastRegistration(registrations);

    expect(ask(listener, "https://music.youtube.com/pagead/x")).toBe(true);
  });
});
