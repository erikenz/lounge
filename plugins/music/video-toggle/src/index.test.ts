import { Script } from "node:vm";

import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import { renderVideoToggleScript } from "./script";
import { createTestContext } from "./test-support";

describe("video-toggle definition", () => {
  it("defaults to song mode and declares the injection capability", () => {
    expect(plugin.id).toBe("video-toggle");
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: { defaultMode: "song" },
      success: true,
    });
    expect(describeSettings(plugin)?.injectsIntoPage).toBe(true);
    expect(describeSettings(plugin)?.fields).toStrictEqual([
      {
        key: "defaultMode",
        label: "Default playback mode",
        options: [
          { label: "Song (cover art)", value: "song" },
          { label: "Video", value: "video" },
        ],
        type: "select",
      },
    ]);
  });

  it("rejects an unknown mode", () => {
    expect(
      plugin.config?.schema?.safeParse({ defaultMode: "audio" }).success
    ).toBe(false);
  });
});

describe("video-toggle component", () => {
  it("injects the mode script, re-injects on config change and tears down", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const injects: string[] = [];
    const withInject = {
      ...ctx,
      inject: {
        page: (script: string) => {
          injects.push(script);
          return Promise.resolve();
        },
      },
    } as typeof ctx;

    const dispose = plugin.component?.(withInject);

    expect(injects).toHaveLength(1);
    expect(injects[0]).toContain('"song"');

    ctx.set("defaultMode", "video");

    expect(injects).toHaveLength(2);
    expect(injects[1]).toContain('"video"');

    if (typeof dispose === "function") {
      dispose();
    }

    expect(injects.at(-1)).toContain("__loungeVideoToggle");

    await cleanup();
  });

  it("builds a self-contained script that drives YTM's own playback mode", () => {
    const script = renderVideoToggleScript("song");

    expect(script).toContain("ATV_PREFERRED");
    expect(script).toContain("OMV_PREFERRED");
    expect(script).toContain(
      YOUTUBE_SELECTORS.music.videoToggle.songVideoSelector
    );
    expect(script).toContain(
      YOUTUBE_SELECTORS.music.videoToggle.songImageSelector
    );
    expect(script).toContain(
      YOUTUBE_SELECTORS.music.videoToggle.avToggleSelector
    );
    expect(() => new Script(script)).not.toThrow();
  });
});
