import { describe, expect, it } from "vitest";

import {
  appendQueueItems,
  moveQueueItem,
  queueItemFromTrack,
  removeFirstByVideoId,
  removeQueueItem,
  sanitizeQueueItem,
  takeFirstQueueItem,
  takeQueueItem,
} from "./queue";

const item = (id: string, videoId = `v${id}`) => ({
  author: "Artist",
  durationSeconds: 120,
  id,
  title: `Title ${id}`,
  videoId,
});

describe("queue helpers", () => {
  it("sanitizes untrusted items and truncates long text", () => {
    const sanitized = sanitizeQueueItem(
      {
        id: "x",
        videoId: "dQw4w9WgXcQ",
        title: "t".repeat(300),
        author: "a".repeat(200),
        durationSeconds: -4,
      },
      "fallback"
    );

    expect(sanitized).not.toBeNull();
    expect(sanitized?.id).toBe("x");
    expect(sanitized?.title).toHaveLength(200);
    expect(sanitized?.author).toHaveLength(120);
    expect(sanitized?.durationSeconds).toBe(0);
    expect(sanitizeQueueItem({ videoId: "bad id!" })).toBeNull();
    expect(sanitizeQueueItem({ id: "only-id" })).toBeNull();
  });

  it("builds items from tracks and appends with fresh ids", () => {
    let counter = 0;
    const fromTrack = queueItemFromTrack(
      {
        author: "Channel",
        lengthSeconds: 90,
        thumbnails: [],
        title: "Song",
        videoId: "abc123",
      },
      "id1"
    );

    expect(fromTrack).toStrictEqual({
      author: "Channel",
      durationSeconds: 90,
      id: "id1",
      title: "Song",
      videoId: "abc123",
    });

    const next = appendQueueItems([item("a")], [item("b"), item("c")], () => {
      counter += 1;
      return `fresh-${counter}`;
    });

    expect(next.map((entry) => entry.id)).toStrictEqual([
      "a",
      "fresh-1",
      "fresh-2",
    ]);
    expect(next[1]?.videoId).toBe("vb");
  });

  it("caps the queue at 200 items", () => {
    const huge = Array.from({ length: 250 }, (_, index) => item(`id${index}`));
    const next = appendQueueItems([], huge, () => "x");

    expect(next).toHaveLength(200);
  });

  it("removes, moves and takes entries", () => {
    const queue = [item("a"), item("b"), item("c")];

    expect(removeQueueItem(queue, "b").map((entry) => entry.id)).toStrictEqual([
      "a",
      "c",
    ]);
    expect(moveQueueItem(queue, "c", 0).map((entry) => entry.id)).toStrictEqual(
      ["c", "a", "b"]
    );
    expect(moveQueueItem(queue, "missing", 0)).toBe(queue);
    expect(takeQueueItem(queue, "b").item?.id).toBe("b");
    expect(
      takeQueueItem(queue, "b").queue.map((entry) => entry.id)
    ).toStrictEqual(["a", "c"]);
    expect(takeFirstQueueItem(queue).item?.id).toBe("a");
    expect(
      takeFirstQueueItem(queue).queue.map((entry) => entry.id)
    ).toStrictEqual(["b", "c"]);
    expect(
      removeFirstByVideoId(queue, "vb").map((entry) => entry.id)
    ).toStrictEqual(["a", "c"]);
  });
});
