import type { Track } from "@lounge/core";
import { describe, expect, it } from "vitest";

import { readChannels, readDefaults, setChannelDefault } from "./defaults";
import plugin from "./index";
import { createTestContext } from "./test-support";

const track = (videoId: string, author: string): Track => ({
  author,
  lengthSeconds: 200,
  thumbnails: [],
  title: `Track ${videoId}`,
  videoId,
});

describe("channel-defaults definition", () => {
  it("publishes the contract id and a config schema", () => {
    expect(plugin.id).toBe("channel-defaults");
    expect(plugin.config?.schema?.safeParse({}).success).toBe(true);
    expect(
      plugin.config?.schema?.safeParse({ defaults: { A: 2 } }).success
    ).toBe(false);
  });
});

describe("channel-defaults component", () => {
  it("applies a channel default when that channel starts", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);
    expect(readChannels(ctx)).toEqual(["Quiet"]);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("applies the default for the track that is already playing on enable", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Loud", 0.9);
    stateStore.update({ track: track("one", "Loud") });

    const disposer = plugin.component?.(ctx);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.9, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("does not re-apply for the same track and stops on dispose", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });

    const { playback } = stateStore.get();
    stateStore.update({ playback: { ...playback, volume: 0.8 } });
    stateStore.update({ track: track("one", "Quiet") });
    expect(stateStore.get().playback.volume).toBeCloseTo(0.8, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    stateStore.update({ track: track("two", "Quiet") });
    expect(stateStore.get().playback.volume).toBeCloseTo(0.8, 5);

    await cleanup();
  });
});

describe("channel-defaults overlay", () => {
  it("lists played channels with their stored defaults", async () => {
    const { cleanup, ctx, overlays, stateStore } =
      await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);
    stateStore.update({ track: track("one", "Quiet") });

    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";
    expect(overlays[0]?.options.width).toBe(280);
    expect(overlays[0]?.options.height).toBe(200);
    expect(html).toContain('value="0.25"');
    expect(html).toContain("Quiet");
    expect(readDefaults(ctx)).toEqual({ Quiet: 0.25 });

    await cleanup();
  });

  it("escapes channel names and says so when nothing was played", async () => {
    const { cleanup, ctx, overlays, stateStore } =
      await createTestContext(plugin);
    stateStore.update({ track: track("one", "<b>evil</b>") });

    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";
    expect(html).toContain("&lt;b&gt;evil&lt;/b&gt;");

    await cleanup();

    const second = await createTestContext(plugin);
    await plugin.overlay?.(second.ctx);
    expect(second.overlays[0]?.html()).toContain("No channels played yet.");

    await second.cleanup();
  });
});
