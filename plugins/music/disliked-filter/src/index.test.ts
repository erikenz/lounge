import { Script } from "node:vm";

import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

import { addBlocked, isBlocked, readBlocked, removeBlocked } from "./blocklist";
import plugin from "./index";
import { renderDislikedPanelHtml } from "./panel";
import {
  renderDislikedFilterScript,
  renderDislikedFilterTeardownScript,
} from "./script";
import { createTestContext } from "./test-support";

describe("disliked-filter blocklist", () => {
  it("adds, dedupes and removes entries", () => {
    const first = addBlocked([], { author: "A", title: "T", videoId: "v1" });

    expect(first).toStrictEqual([{ author: "A", title: "T", videoId: "v1" }]);
    expect(isBlocked(first, "v1")).toBe(true);
    expect(addBlocked(first, { author: "A", title: "T", videoId: "v1" })).toBe(
      first
    );
    expect(removeBlocked(first, "v1")).toStrictEqual([]);
  });
});

describe("disliked-filter definition", () => {
  it("defaults to an empty list and hides blocked tracks", () => {
    expect(plugin.id).toBe("disliked-filter");
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: { blocked: [], hideInLists: true },
      success: true,
    });
    expect(describeSettings(plugin)?.injectsIntoPage).toBe(true);
    expect(describeSettings(plugin)?.fields).toStrictEqual([
      {
        key: "hideInLists",
        label: "Hide blocked tracks in queues and playlists",
        type: "boolean",
      },
    ]);
  });
});

describe("disliked-filter component", () => {
  it("skips a blocked track and pushes the filter script", async () => {
    const harness = await createTestContext(plugin);
    const send =
      vi.fn<(action: "play" | "pause" | "next" | "previous") => void>();
    const injects: string[] = [];
    const ctx: typeof harness.ctx = {
      ...harness.ctx,
      inject: {
        page: (script: string) => {
          injects.push(script);
          return Promise.resolve();
        },
      },
      transport: { send },
    };

    ctx.set("blocked", [{ author: "A", title: "T", videoId: "v1" }]);
    harness.stateStore.update({
      track: {
        author: "A",
        lengthSeconds: 200,
        thumbnails: [],
        title: "T",
        videoId: "v1",
      },
    });

    const dispose = plugin.component?.(ctx);

    expect(send).toHaveBeenCalledWith("next");
    expect(injects.at(-1)).toContain('["v1"]');

    ctx.set("blocked", []);

    expect(injects.at(-1)).toContain("[]");

    if (typeof dispose === "function") {
      dispose();
    }
    await harness.cleanup();
  });

  it("blocks the current track and unblocks through panel commands", async () => {
    const harness = await createTestContext(plugin);
    const { ctx } = harness;

    harness.stateStore.update({
      track: {
        author: "Artist",
        lengthSeconds: 120,
        thumbnails: [],
        title: "Song",
        videoId: "v9",
      },
    });

    plugin.handlePanelCommand?.(ctx, "block-current", undefined);

    expect(readBlocked(ctx)).toStrictEqual([
      { author: "Artist", title: "Song", videoId: "v9" },
    ]);

    plugin.handlePanelCommand?.(ctx, "unblock", "v9");

    expect(readBlocked(ctx)).toStrictEqual([]);

    await harness.cleanup();
  });
});

describe("disliked-filter panel", () => {
  it("lists blocked tracks with a remove button", () => {
    const html = renderDislikedPanelHtml({
      blocked: [{ author: "Artist", title: "Song", videoId: "v9" }],
    });

    expect(html).toContain("Song — Artist");
    expect(html).toContain('data-video-id="v9"');
  });
});

describe("disliked-filter script", () => {
  it("renders parseable filter and teardown scripts", () => {
    for (const script of [
      renderDislikedFilterScript({ blockedIds: ["v1"], hideInLists: true }),
      renderDislikedFilterTeardownScript(),
    ]) {
      expect(() => new Script(script)).not.toThrow();
    }

    expect(
      renderDislikedFilterScript({ blockedIds: ["v1"], hideInLists: true })
    ).toContain("lounge-disliked-hide");
  });
});
