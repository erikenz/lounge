import { describe, expect, it } from "vitest";

import {
  artistFor,
  lrclibGetUrl,
  lrclibLooseSearchUrl,
  lrclibSearchUrl,
  parseLrc,
  pickFromGet,
  pickFromSearch,
  titleFor,
} from "./lrclib";

describe(parseLrc, () => {
  it("converts centisecond timestamps to milliseconds", () => {
    const lines = parseLrc("[00:18.83]first\n[01:00.90]second");

    expect(lines).toStrictEqual([
      { startTimeMs: 18_830, text: "first" },
      { startTimeMs: 60_900, text: "second" },
    ]);
  });

  it("reads one, two and three fraction digits as the same scale", () => {
    const lines = parseLrc(
      "[00:05]none\n[00:06.8]tenths\n[00:07.83]centis\n[00:08.834]millis"
    );

    expect(lines.map((line) => line.startTimeMs)).toStrictEqual([
      5000,
      6000 + 800,
      7000 + 830,
      8000 + 834,
    ]);
  });

  it("accepts the colon fraction variant some writers emit", () => {
    expect(parseLrc("[00:05:50]text")).toStrictEqual([
      { startTimeMs: 5500, text: "text" },
    ]);
  });

  it("turns one line with several timestamps into one line per timestamp", () => {
    const lines = parseLrc("[00:10.00][01:20.00]Chorus");

    expect(lines).toStrictEqual([
      { startTimeMs: 10_000, text: "Chorus" },
      { startTimeMs: 80_000, text: "Chorus" },
    ]);
  });

  it("ignores metadata tags, prose and timestamps with no text", () => {
    const lines = parseLrc(
      [
        "[ar:Rick Astley]",
        "[offset:500]",
        "[00:18.83]",
        "not a lyric line",
        "[00:22.82]second",
        "",
      ].join("\n")
    );

    expect(lines).toStrictEqual([{ startTimeMs: 22_820, text: "second" }]);
  });

  it("skips malformed timestamps instead of inventing a time", () => {
    const lines = parseLrc(
      "[00:75.00]out of range\n[xx:yy]worse\n[00:01.00]fine"
    );

    expect(lines).toStrictEqual([{ startTimeMs: 1000, text: "fine" }]);
  });

  it("sorts by start time and drops exact duplicates", () => {
    const lines = parseLrc(
      ["[00:30.00]b", "[00:10.00]a", "[00:30.00]b", "[00:20.00]c"].join("\n")
    );

    expect(lines).toStrictEqual([
      { startTimeMs: 10_000, text: "a" },
      { startTimeMs: 20_000, text: "c" },
      { startTimeMs: 30_000, text: "b" },
    ]);
  });

  it("returns nothing for text with no timestamps at all", () => {
    expect(parseLrc("just plain lyrics")).toStrictEqual([]);
    expect(parseLrc("")).toStrictEqual([]);
  });
});

describe(artistFor, () => {
  it("strips YouTube Music's auto-generated channel suffix", () => {
    expect(artistFor("Rick Astley - Topic")).toBe("Rick Astley");
    expect(artistFor("Some Band - topic")).toBe("Some Band");
  });

  it("leaves a real artist name alone", () => {
    expect(artistFor("Rick Astley")).toBe("Rick Astley");
    expect(artistFor("Simon & Garfunkel")).toBe("Simon & Garfunkel");
    expect(artistFor(" Rick Astley ")).toBe("Rick Astley");
  });
});

describe(titleFor, () => {
  it("drops the bracket noise a video title carries", () => {
    expect(titleFor("Never Gonna Give You Up (Official Video)")).toBe(
      "Never Gonna Give You Up"
    );
    expect(titleFor("Song [Official Audio]")).toBe("Song");
    expect(titleFor("Song (4K Remastered)")).toBe("Song");
  });

  it("keeps a qualifier that changes which recording it is", () => {
    expect(titleFor("Song (Live at Wembley)")).toBe("Song (Live at Wembley)");
    expect(titleFor("Song")).toBe("Song");
  });

  it("never returns an empty title", () => {
    expect(titleFor("(Official Video)")).toBe("(Official Video)");
  });
});

describe("request URLs", () => {
  const query = {
    artist: "Rick Astley",
    durationSeconds: 214,
    title: "Never Gonna Give You Up",
  };

  it("builds the exact-match lookup with an integer duration", () => {
    const url = new URL(lrclibGetUrl(query));

    expect(url.origin).toBe("https://lrclib.net");
    expect(url.pathname).toBe("/api/get");
    expect(url.searchParams.get("artist_name")).toBe("Rick Astley");
    expect(url.searchParams.get("track_name")).toBe("Never Gonna Give You Up");
    expect(url.searchParams.get("duration")).toBe("214");
  });

  it("omits a duration it does not know", () => {
    expect(
      new URL(lrclibGetUrl({ ...query, durationSeconds: 0 })).searchParams.has(
        "duration"
      )
    ).toBe(false);
  });

  it("builds the structured search without a duration", () => {
    const url = new URL(lrclibSearchUrl(query));

    expect(url.pathname).toBe("/api/search");
    expect(url.searchParams.get("artist_name")).toBe("Rick Astley");
    expect(url.searchParams.has("duration")).toBe(false);
  });

  it("builds the loose search as one free-text query", () => {
    expect(new URL(lrclibLooseSearchUrl(query)).searchParams.get("q")).toBe(
      "Rick Astley Never Gonna Give You Up"
    );
  });
});

describe(pickFromGet, () => {
  it("returns the LRC text of a record", () => {
    expect(
      pickFromGet({
        duration: 214,
        syncedLyrics: "[00:18.83]hi",
        trackName: "x",
      })
    ).toBe("[00:18.83]hi");
  });

  it("returns null for a record without timed lyrics", () => {
    expect(pickFromGet({ plainLyrics: "hi", syncedLyrics: null })).toBeNull();
    expect(pickFromGet({ syncedLyrics: "   " })).toBeNull();
  });

  it("returns null for a payload that is not a record", () => {
    for (const payload of [null, undefined, "text", [], { syncedLyrics: 42 }]) {
      expect(pickFromGet(payload)).toBeNull();
    }
  });
});

const record = (duration: number, syncedLyrics: string | null) => ({
  duration,
  syncedLyrics,
});

describe(pickFromSearch, () => {
  it("takes the first result that has timed lyrics", () => {
    const payload = [
      record(200, null),
      record(201, "[00:01.00]second"),
      record(202, "[00:01.00]third"),
    ];

    expect(pickFromSearch(payload, 0)).toBe("[00:01.00]second");
  });

  it("prefers the hit whose duration matches ours", () => {
    const payload = [
      record(120, "[00:01.00]live"),
      record(214, "[00:01.00]studio"),
    ];

    expect(pickFromSearch(payload, 214)).toBe("[00:01.00]studio");
  });

  it("refuses a hit more than fifteen seconds off", () => {
    expect(pickFromSearch([record(120, "[00:01.00]live")], 214)).toBeNull();
  });

  it("returns null when nothing has timed lyrics", () => {
    expect(pickFromSearch([record(214, null)], 214)).toBeNull();
    expect(pickFromSearch([], 214)).toBeNull();
    expect(pickFromSearch(null, 214)).toBeNull();
  });
});
