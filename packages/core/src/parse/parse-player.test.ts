import { describe, expect, it } from "vitest";

import basicFixture from "../../fixtures/player-basic.json";
import emptyFixture from "../../fixtures/player-empty.json";
import frameworkUpdatesFixture from "../../fixtures/player-framework-updates.json";
import missingFirstFixture from "../../fixtures/player-missing-first.json";
import { parsePlayer } from "./parse-player";

describe(parsePlayer, () => {
  it("reads videoDetails from the canonical nested response", () => {
    const info = parsePlayer(basicFixture);

    expect(info).not.toBeNull();
    expect(info?.videoId).toBe("dQw4w9WgXcQ");
    expect(info?.title).toBe("Sample Song 1");
    expect(info?.author).toBe("Example Artist 1");
    expect(info?.lengthSeconds).toBe(213);
    expect(info?.playabilityStatus).toStrictEqual({
      status: "OK",
      reason: null,
    });
    expect(info?.thumbnails).toHaveLength(2);
    expect(info?.thumbnails[1]).toStrictEqual({
      url: "https://lh3.example/song-1-large.jpg",
      width: 720,
      height: 720,
    });
    expect(info?.track.videoId).toBe(info?.videoId);
  });

  it("finds videoDetails buried in frameworkUpdates arrays", () => {
    const info = parsePlayer(frameworkUpdatesFixture);

    expect(info?.videoId).toBe("kXYiU_JCYtU");
    expect(info?.lengthSeconds).toBe(185);
    expect(info?.playabilityStatus).toStrictEqual({
      status: "UNPLAYABLE",
      reason: "This video is not available",
    });
  });

  it("skips a videoDetails object without a videoId", () => {
    const info = parsePlayer(missingFirstFixture);

    expect(info?.videoId).toBe("kJQP7kiw5Fk");
    expect(info?.lengthSeconds).toBe(281);
  });

  it("returns null when the response carries no details", () => {
    expect(parsePlayer(emptyFixture)).toBeNull();
  });

  it("returns null for non-object payloads", () => {
    expect(parsePlayer(null)).toBeNull();
    expect(parsePlayer("not json")).toBeNull();
    expect(parsePlayer([])).toBeNull();
  });

  it("keeps thumbnails empty when the shape changes", () => {
    const info = parsePlayer({
      videoDetails: { videoId: "abc", title: "T", thumbnail: "changed" },
    });

    expect(info?.thumbnails).toStrictEqual([]);
    expect(info?.lengthSeconds).toBe(0);
    expect(info?.playabilityStatus).toBeNull();
  });

  it("normalises protocol-relative thumbnail URLs", () => {
    const info = parsePlayer({
      videoDetails: {
        videoId: "abc",
        title: "T",
        thumbnail: {
          thumbnails: [
            {
              url: "//i.ytimg.com/vi/abc/default.jpg",
              width: "120",
              height: "90",
            },
          ],
        },
      },
    });

    expect(info?.thumbnails).toStrictEqual([
      {
        url: "https://i.ytimg.com/vi/abc/default.jpg",
        width: 120,
        height: 90,
      },
    ]);
  });
});
