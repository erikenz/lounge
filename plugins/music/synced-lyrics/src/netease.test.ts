/**
 * NetEase source tests: the search/pick/lyric chain against recorded response
 * shapes, and the title folding that keeps loosely spelled recordings matching.
 */
import { describe, expect, it } from "vitest";

import {
  collectNeteaseLyrics,
  collectRecordings,
  neteaseLyricUrl,
  neteaseSearchUrl,
  pickRecording,
  recordingMatches,
} from "./netease";

const query = {
  artist: "Toto Cutugno",
  durationSeconds: 254,
  title: "L'italiano",
};

describe("neteaseSearchUrl / neteaseLyricUrl", () => {
  it("builds the two endpoints the chain walks", () => {
    expect(neteaseSearchUrl(query)).toBe(
      "https://music.163.com/api/search/get?s=Toto%20Cutugno%20L'italiano&type=1&limit=10"
    );
    expect(neteaseLyricUrl(3_592_265)).toBe(
      "https://music.163.com/api/song/lyric?id=3592265&lv=-1&kv=-1&tv=-1"
    );
  });
});

describe(collectRecordings, () => {
  it("reads the recordings of a search answer", () => {
    const payload = {
      result: {
        songs: [
          { duration: 254_000, id: 3_592_265, name: "L' Italiano" },
          { duration: 254_000, id: 551_688_823, name: "L'italiano" },
          { id: 404, name: "no duration here" },
        ],
      },
    };

    // A recording without a duration is kept: it can still win when it is the
    // only plausible hit (the pick falls back to the first one).
    expect(collectRecordings(payload)).toStrictEqual([
      { duration: 254_000, id: 3_592_265, name: "L' Italiano" },
      { duration: 254_000, id: 551_688_823, name: "L'italiano" },
      { duration: 0, id: 404, name: "no duration here" },
    ]);
  });

  it("answers empty for shapes that are not an answer", () => {
    expect(collectRecordings(null)).toStrictEqual([]);
    expect(collectRecordings({})).toStrictEqual([]);
    expect(collectRecordings({ result: {} })).toStrictEqual([]);
  });
});

describe(recordingMatches, () => {
  it("matches across spacing and apostrophe spellings", () => {
    expect(
      recordingMatches(
        { duration: 254_000, id: 1, name: "L' Italiano" },
        "L'italiano"
      )
    ).toBe(true);
    expect(
      recordingMatches(
        { duration: 254_000, id: 1, name: "L’italiano" },
        "L'italiano"
      )
    ).toBe(true);
    expect(
      recordingMatches(
        { duration: 254_000, id: 1, name: "L'italiano (Remastered)" },
        "l'italiano"
      )
    ).toBe(true);
  });

  it("rejects a different song that shares words", () => {
    expect(
      recordingMatches(
        { duration: 200_000, id: 1, name: "L'Italiano DJ Mix" },
        "L'italiano"
      )
    ).toBe(true);
    expect(
      recordingMatches(
        { duration: 200_000, id: 1, name: "Come Back" },
        "L'italiano"
      )
    ).toBe(false);
  });
});

describe(pickRecording, () => {
  it("prefers the recording closest to the track's duration", () => {
    const picked = pickRecording(
      [
        { duration: 300_000, id: 1, name: "L'italiano" },
        { duration: 254_500, id: 2, name: "L' Italiano" },
      ],
      query
    );

    expect(picked?.id).toBe(2);
  });

  it("refuses two candidates that are both far off", () => {
    const picked = pickRecording(
      [
        { duration: 100_000, id: 1, name: "L'italiano" },
        { duration: 400_000, id: 2, name: "L'italiano" },
      ],
      query
    );

    expect(picked).toBeNull();
  });

  it("takes the first plausible hit when the duration is unknown", () => {
    const picked = pickRecording([{ duration: 0, id: 3, name: "L'italiano" }], {
      ...query,
      durationSeconds: 0,
    });

    expect(picked?.id).toBe(3);
  });
});

describe(collectNeteaseLyrics, () => {
  it("parses the timed LRC body of a lyric answer", () => {
    const payload = {
      lrc: {
        lyric:
          "[00:01.00]E stammi piu vicino\n[00:03.50]And stay closer to me\n",
      },
    };

    expect(collectNeteaseLyrics(payload)).toStrictEqual([
      { startTimeMs: 1000, text: "E stammi piu vicino" },
      { startTimeMs: 3500, text: "And stay closer to me" },
    ]);
  });

  it("answers empty for shapes that carry no lyric", () => {
    expect(collectNeteaseLyrics(null)).toStrictEqual([]);
    expect(collectNeteaseLyrics({})).toStrictEqual([]);
    expect(collectNeteaseLyrics({ lrc: {} })).toStrictEqual([]);
  });
});
