import { once } from "node:events";

import { describe, expect, it } from "vitest";

import { fetchTimedLyrics } from "./provider";
import type { LyricsFetch } from "./provider";

/** One recorded request. */
interface Call {
  readonly headers: Readonly<Record<string, string>>;
  readonly url: string;
}

interface Answer {
  readonly body?: unknown;
  readonly status?: number;
}

/** A `/api/get` record shape, trimmed to what the parser reads. */
const record = (syncedLyrics: string | null, duration = 214) => ({
  artistName: "Rick Astley",
  duration,
  plainLyrics: "plain",
  syncedLyrics,
  trackName: "Never Gonna Give You Up",
});

/**
 * A fake LRCLIB: the answer per endpoint, and the calls it recorded.
 *
 * Endpoints are keyed by path so a test states the fallback it exercises
 * instead of the order the URLs happen to be built in.
 */
const createLrclib = (
  answers: Readonly<Record<string, Answer | "reject">>
): { readonly calls: readonly Call[]; readonly fetch: LyricsFetch } => {
  const calls: Call[] = [];
  const fetch: LyricsFetch = (url, init) => {
    calls.push({ headers: init.headers, url });
    const path = new URL(url).pathname;
    const answer = answers[path];
    if (answer === "reject" || answer === undefined) {
      return Promise.reject(new Error(`no route for ${path}`));
    }
    const status = answer.status ?? 200;
    return Promise.resolve({
      json: () => Promise.resolve(answer.body),
      ok: status >= 200 && status < 300,
      status,
    });
  };
  return { calls, fetch };
};

const query = {
  artist: "Rick Astley",
  durationSeconds: 214,
  title: "Never Gonna Give You Up",
};

/**
 * A `fetch` that rejects with `value` verbatim.
 *
 * Only a caller's own `fetch` can do that — LRCLIB's own tiers always surface an
 * `Error` — so this is the one stand-in for a non-`Error` rejection.
 */
const rejectingWith =
  (value: unknown): LyricsFetch =>
  () =>
    // oxlint-disable-next-line prefer-promise-reject-errors -- a non-Error rejection is exactly the case under test.
    Promise.reject(value);

describe(fetchTimedLyrics, () => {
  it("answers from the exact lookup and stops there", async () => {
    const lrclib = createLrclib({
      "/api/get": { body: record("[00:18.83]We're no strangers to love") },
    });

    const answer = await fetchTimedLyrics(query, { fetch: lrclib.fetch });

    expect(answer).toStrictEqual({
      provider: "lrclib",
      lines: [{ startTimeMs: 18_830, text: "We're no strangers to love" }],
    });
    expect(lrclib.calls).toHaveLength(1);
    expect(lrclib.calls[0]?.url).toContain("/api/get");
  });

  it("identifies itself with a User-Agent, as LRCLIB asks", async () => {
    const lrclib = createLrclib({
      "/api/get": { body: record(null) },
      "/api/search": { body: [] },
    });

    await fetchTimedLyrics(query, { fetch: lrclib.fetch });

    const headers = lrclib.calls[0]?.headers ?? {};

    expect(headers["User-Agent"]).toContain("Lounge");
    expect(headers.Accept).toBe("application/json");
  });

  it("falls back to the structured search when there is no exact record", async () => {
    const lrclib = createLrclib({
      "/api/get": { status: 404 },
      "/api/search": { body: [record(null), record("[00:05.00]found")] },
    });

    const answer = await fetchTimedLyrics(query, { fetch: lrclib.fetch });

    expect(answer).toStrictEqual({
      provider: "lrclib",
      lines: [{ startTimeMs: 5000, text: "found" }],
    });
    expect(
      lrclib.calls.map((call) => new URL(call.url).pathname)
    ).toStrictEqual(["/api/get", "/api/search"]);
    // The first search is the structured one, not the free-text query.
    expect(lrclib.calls[1]?.url).toContain("artist_name=Rick+Astley");
  });

  it("picks the search hit whose duration is within tolerance", async () => {
    const lrclib = createLrclib({
      "/api/get": { status: 404 },
      // Relevance order, not duration order: the live cut ranks first.
      "/api/search": {
        body: [
          record("[00:01.00]live", 600),
          record("[00:02.00]studio", 212),
          record("[00:03.00]cover", 205),
        ],
      },
    });

    const answer = await fetchTimedLyrics(
      { ...query, durationSeconds: 214 },
      { fetch: lrclib.fetch }
    );

    expect(answer).toStrictEqual({
      provider: "lrclib",
      lines: [{ startTimeMs: 2000, text: "studio" }],
    });
  });

  it("takes the first timed hit when the track duration is unknown", async () => {
    const lrclib = createLrclib({
      "/api/get": { status: 404 },
      "/api/search": {
        body: [record("[00:01.00]live", 600), record("[00:02.00]studio", 212)],
      },
    });

    const answer = await fetchTimedLyrics(
      { ...query, durationSeconds: 0 },
      { fetch: lrclib.fetch }
    );

    expect(answer).toStrictEqual({
      provider: "lrclib",
      lines: [{ startTimeMs: 1000, text: "live" }],
    });
  });

  it("falls back to the free-text search when the structured one is empty", async () => {
    const searched: string[] = [];
    const fetch: LyricsFetch = (url) => {
      searched.push(url);
      const path = new URL(url).pathname;
      if (path === "/api/get") {
        return Promise.resolve({
          json: () => Promise.resolve(null),
          ok: false,
          status: 404,
        });
      }
      const structured = new URL(url).searchParams.has("artist_name");
      return Promise.resolve({
        json: () =>
          Promise.resolve(structured ? [] : [record("[00:09.50]loose")]),
        ok: true,
        status: 200,
      });
    };

    const answer = await fetchTimedLyrics(query, { fetch });

    expect(answer).toStrictEqual({
      provider: "lrclib",
      lines: [{ startTimeMs: 9500, text: "loose" }],
    });
    expect(searched).toHaveLength(3);
    expect(new URL(searched[2] ?? "").searchParams.get("q")).toBe(
      "Rick Astley Never Gonna Give You Up"
    );
  });

  it("keeps trying after a failed request", async () => {
    const lrclib = createLrclib({
      "/api/get": { status: 500 },
      "/api/search": { body: [record("[00:01.00]after a 500")] },
    });

    await expect(
      fetchTimedLyrics(query, { fetch: lrclib.fetch })
    ).resolves.toStrictEqual({
      provider: "lrclib",
      lines: [{ startTimeMs: 1000, text: "after a 500" }],
    });
  });

  it("resolves null when no source has timed lyrics at all", async () => {
    const lrclib = createLrclib({
      "/api/get": { body: record(null) },
      "/api/search": { body: [] },
      "/api/v2/search": { body: [] },
    });

    // Auto consults NetEase after LRCLIB's three tiers; with every source
    // empty the lookup answers null, and the call list shows the whole chain:
    // LRCLIB's get, its structured search, its free-text search, then the
    // NetEase search — whose empty recording list stops it before a lyric
    // call. (The shared fake captures every provider's calls.)
    await expect(
      fetchTimedLyrics(query, { fetch: lrclib.fetch })
    ).resolves.toBeNull();

    const { calls } = lrclib;

    expect(calls).toHaveLength(4);
    expect(
      calls.filter((call) => new URL(call.url).host === "lrclib.net")
    ).toHaveLength(3);
    expect(
      calls.filter((call) => new URL(call.url).host === "music.163.com")
    ).toHaveLength(1);
  });

  it("asks only the configured provider when the fallback switch is off", async () => {
    const lrclib = createLrclib({
      "/api/get": { body: record(null) },
      "/api/search": { body: [] },
      "/api/v2/search": { body: [] },
    });

    // The switch off means the configured provider's answer — or its honest
    // "nothing" — is what the track gets: NetEase is not asked in its place.
    await expect(
      fetchTimedLyrics(query, { fetch: lrclib.fetch, fallback: false })
    ).resolves.toBeNull();

    const { calls } = lrclib;

    expect(calls).toHaveLength(3);
    expect(
      calls.filter((call) => new URL(call.url).host === "lrclib.net")
    ).toHaveLength(3);
    expect(
      calls.filter((call) => new URL(call.url).host === "music.163.com")
    ).toHaveLength(0);
  });

  it("falls back to the next provider while the switch is on", async () => {
    const lrclib = createLrclib({
      "/api/get": { body: record(null) },
      "/api/search": { body: [] },
      "/api/v2/search": { body: [] },
    });

    await expect(
      fetchTimedLyrics(query, { fetch: lrclib.fetch, fallback: true })
    ).resolves.toBeNull();
    expect(
      lrclib.calls.filter((call) => new URL(call.url).host === "music.163.com")
    ).toHaveLength(1);
  });

  it("throws when every request failed", async () => {
    const lrclib = createLrclib({
      "/api/get": "reject",
      "/api/search": "reject",
    });

    await expect(
      fetchTimedLyrics(query, { fetch: lrclib.fetch })
    ).rejects.toThrow(/no route/u);
  });

  it("keeps a thrown string, and falls back for a thrown object", async () => {
    // A caller's own `fetch` is the only thing that can reject with a
    // non-`Error`; the message must not become `[object Object]`.
    await expect(
      fetchTimedLyrics(query, { fetch: rejectingWith("offline") })
    ).rejects.toThrow("offline");
    await expect(
      fetchTimedLyrics(query, { fetch: rejectingWith({ cause: "dns" }) })
    ).rejects.toThrow("Lyrics lookup failed");
  });

  it("gives up at the deadline instead of waiting forever", async () => {
    const calls: string[] = [];
    const fetch: LyricsFetch = async (url, init) => {
      calls.push(url);
      // Blocks until the lookup's own deadline aborts the shared signal; the
      // provider owns that deadline, not the test.
      await once(init.signal, "abort");
      throw new Error("aborted");
    };

    await expect(
      fetchTimedLyrics(query, { fetch, timeoutMs: 10 })
    ).rejects.toThrow(/aborted/u);
    // The remaining tiers are not attempted on an expired deadline.
    expect(calls).toHaveLength(1);
  });
});
