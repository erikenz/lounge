import { describe, expect, it } from "vitest";

import plugin from "./index";
import {
  clearSkip,
  formatSkipLabel,
  isSkipped,
  readSkipList,
  recordSkip,
  SKIP_LIST_CAPACITY,
} from "./skip-list";
import { createTestContext } from "./test-support";

describe("skip list", () => {
  it("starts empty and records ids in order", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(readSkipList(ctx)).toStrictEqual([]);

    recordSkip(ctx, "aaa");
    recordSkip(ctx, "bbb");

    expect(readSkipList(ctx)).toStrictEqual(["aaa", "bbb"]);
    expect(isSkipped(ctx, "bbb")).toBe(true);

    await cleanup();
  });

  it("dedupes without losing order", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    recordSkip(ctx, "aaa");
    recordSkip(ctx, "bbb");
    recordSkip(ctx, "aaa");

    expect(readSkipList(ctx)).toStrictEqual(["bbb", "aaa"]);

    await cleanup();
  });

  it("caps the list and drops the oldest first", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    for (let index = 0; index < SKIP_LIST_CAPACITY + 5; index += 1) {
      recordSkip(ctx, `id${index}`);
    }

    const stored = readSkipList(ctx);

    expect(stored).toHaveLength(SKIP_LIST_CAPACITY);
    expect(stored[0]).toBe("id5");
    expect(stored.at(-1)).toBe(`id${SKIP_LIST_CAPACITY + 4}`);

    await cleanup();
  });

  it("clears one id and survives a junk config value", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    recordSkip(ctx, "aaa");
    recordSkip(ctx, "bbb");
    clearSkip(ctx, "aaa");

    expect(readSkipList(ctx)).toStrictEqual(["bbb"]);

    // A hand-edited config file bypasses the plugin schema entirely.
    ctx.configStore.setPluginConfig(plugin.id, { skipped: "not-a-list" });

    expect(readSkipList(ctx)).toStrictEqual([]);

    await cleanup();
  });

  it("formats the clipboard label and has an empty one without a track", () => {
    expect(
      formatSkipLabel({
        author: "Nils Frahm",
        lengthSeconds: 240,
        thumbnails: [],
        title: "Says",
        videoId: "abc",
      })
    ).toBe("Says — Nils Frahm");
    expect(formatSkipLabel(null)).toBe("");
  });
});
