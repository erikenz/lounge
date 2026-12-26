import { describe, expect, it } from "vitest";

import continuationFixture from "../../fixtures/next-continuation.json";
import deepShapeFixture from "../../fixtures/next-deep-shape.json";
import initialFixture from "../../fixtures/next-initial.json";
import { MAX_QUEUE_ITEMS, parseNext } from "./parse-next";

const INITIAL_URL =
  "https://music.youtube.com/youtubei/v1/next?prettyPrint=false";
const CONTINUATION_URL =
  "https://music.youtube.com/youtubei/v1/next?prettyPrint=false&continuation=SYNTHETIC_TEST_CONTINUATION_TOKEN";

/** Minimal queue entry, for payloads built inline instead of from a fixture. */
const queueEntry = (videoId: string) => ({
  playlistPanelVideoRenderer: {
    videoId,
    title: { runs: [{ text: "Sample Song 7" }] },
  },
});

describe(parseNext, () => {
  it("reads queue items from playlistPanelVideoRenderer entries", () => {
    const parsed = parseNext(initialFixture, INITIAL_URL);

    expect(parsed.isContinuation).toBe(false);
    expect(parsed.queueItems.map((item) => item.videoId)).toStrictEqual([
      "dQw4w9WgXcQ",
      "kXYiU_JCYtU",
      "kJQP7kiw5Fk",
    ]);
    expect(parsed.queueItems[0]).toStrictEqual({
      videoId: "dQw4w9WgXcQ",
      title: "Sample Song 1",
      author: "Example Artist 1",
      lengthSeconds: 213,
      thumbnails: [
        {
          url: "https://lh3.example/song-1-60.jpg",
          width: 60,
          height: 60,
        },
      ],
    });
    expect(parsed.queueItems[1]?.lengthSeconds).toBe(185);
    expect(parsed.queueItems[2]?.lengthSeconds).toBe(281);
  });

  it("flags continuations by URL and reads wrapper primary renderers", () => {
    const parsed = parseNext(continuationFixture, CONTINUATION_URL);

    expect(parsed.isContinuation).toBe(true);
    // The repeated id is kept verbatim: deduplication is the continuation
    // merge's job, so a queue that intentionally holds a song twice survives.
    expect(parsed.queueItems.map((item) => item.videoId)).toStrictEqual([
      "fJ9rUzIMcZQ",
      "9bZkp7q19f0",
      "fJ9rUzIMcZQ",
    ]);
    expect(parsed.queueItems[1]?.title).toBe("Sample Song 6");
    expect(parsed.queueItems[1]?.lengthSeconds).toBe(253);
    // The wrapper's counterpart renderer is not a queue item.
    expect(parsed.queueItems.map((item) => item.videoId)).not.toContain(
      "unused-counterpart"
    );
  });

  it("finds renderers nested behind arbitrary shapes and parses clock text", () => {
    const parsed = parseNext(deepShapeFixture, INITIAL_URL);

    expect(parsed.queueItems).toHaveLength(1);
    expect(parsed.queueItems[0]).toStrictEqual({
      videoId: "y6120QOlsfU",
      title: "Sample Song 5",
      author: "Example Artist 5",
      lengthSeconds: 3723,
      thumbnails: [],
    });
  });

  it("returns empty results for shape changes instead of throwing", () => {
    expect(parseNext({}, INITIAL_URL)).toStrictEqual({
      queueItems: [],
      isContinuation: false,
    });
    expect(parseNext(null, CONTINUATION_URL).queueItems).toStrictEqual([]);
    expect(
      parseNext({ contents: "not a renderer" }, INITIAL_URL).queueItems
    ).toStrictEqual([]);
  });

  it("keeps the same song twice when the queue really holds it twice", () => {
    const parsed = parseNext(
      { contents: [queueEntry("repeatMe"), queueEntry("repeatMe")] },
      INITIAL_URL
    );

    // Deduplication belongs to the continuation merge, not to a replacement.
    expect(parsed.queueItems.map((item) => item.videoId)).toStrictEqual([
      "repeatMe",
      "repeatMe",
    ]);
  });

  it("stops parsing at the queue limit instead of reading the whole payload", () => {
    const parsed = parseNext(
      {
        contents: Array.from({ length: 500 }, (_, index) =>
          queueEntry(`cap-${index}`)
        ),
      },
      INITIAL_URL
    );

    // The window starts at now playing, so the head survives and the tail (past
    // anything a reader can reach) is what gets cut.
    expect(parsed.queueItems).toHaveLength(MAX_QUEUE_ITEMS);
    expect(parsed.queueItems[0]?.videoId).toBe("cap-0");
    expect(parsed.queueItems.at(-1)?.videoId).toBe(
      `cap-${MAX_QUEUE_ITEMS - 1}`
    );
  });

  it("continues past an empty thumbnail record and normalises URLs", () => {
    const parsed = parseNext(
      {
        contents: [
          {
            playlistPanelVideoRenderer: {
              videoId: "protocolRelative",
              title: { runs: [{ text: "Sample Song 8" }] },
              thumbnail: { thumbnails: [] },
              musicThumbnailRenderer: {
                thumbnail: {
                  thumbnails: [
                    {
                      url: "//i.ytimg.com/vi/protocolRelative/default.jpg",
                      width: 120,
                      height: 90,
                    },
                  ],
                },
              },
            },
          },
        ],
      },
      INITIAL_URL
    );

    expect(parsed.queueItems[0]?.thumbnails).toStrictEqual([
      {
        url: "https://i.ytimg.com/vi/protocolRelative/default.jpg",
        width: 120,
        height: 90,
      },
    ]);
  });
});
