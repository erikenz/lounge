import type { LoungeStore, Track } from "@lounge/core";
import { describe, expect, it } from "vitest";

import {
  readChannels,
  readDefaults,
  setChannelDefault,
  VOLUME_EPSILON,
} from "./defaults";
import plugin, { OPEN_PANEL_ACTION } from "./index";
import { createTestContext } from "./test-support";

const track = (videoId: string, author: string): Track => ({
  author,
  lengthSeconds: 200,
  thumbnails: [],
  title: `Track ${videoId}`,
  videoId,
});

/** The video hook's forwarder: one `volumechange` becomes one store write. */
const reportVolume = (stateStore: LoungeStore, volume: number): void => {
  const { playback } = stateStore.get();
  stateStore.update({ playback: { ...playback, volume } });
};

/** Every level the plugin wrote through the store writer. */
const recordVolumeWrites = (stateStore: LoungeStore): number[] => {
  const writes: number[] = [];
  const { update } = stateStore;
  stateStore.update = (patch) => {
    if (patch.playback?.volume !== undefined) {
      writes.push(patch.playback.volume);
    }
    update(patch);
  };
  return writes;
};

describe("channel-defaults definition", () => {
  it("publishes the contract id and defaults the panel closed", () => {
    expect(plugin.id).toBe("channel-defaults");
    expect(plugin.config?.schema?.safeParse({}).success).toBe(true);
    expect(plugin.config?.schema?.safeParse({}).data).toMatchObject({
      autoOpenPanel: false,
    });
    expect(
      plugin.config?.schema?.safeParse({ defaults: { A: 2 } }).success
    ).toBe(false);
  });
});

describe("channel-defaults component", () => {
  it("applies the default as soon as the track starts", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const writes = recordVolumeWrites(stateStore);
    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });

    expect(readChannels(ctx)).toStrictEqual(["Quiet"]);
    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);
    expect(writes).toStrictEqual([0.25]);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("applies the default when the restore landed before the track change", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const writes = recordVolumeWrites(stateStore);
    const disposer = plugin.component?.(ctx);

    // The live failure mode: YouTube's restore arrives while the store still
    // holds the previous (or no) track, so it matches nothing.
    reportVolume(stateStore, 0.4);
    stateStore.update({ track: track("one", "Quiet") });

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);
    expect(writes).toStrictEqual([0.4, 0.25]);

    // A second restore for the same track is still covered by the re-assert.
    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("re-asserts once when the restore lands after the write", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const writes = recordVolumeWrites(stateStore);
    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);

    // The late restore wins against the immediate write, so it is written back.
    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);
    expect(writes).toStrictEqual([0.25, 0.4, 0.25]);

    // Marker spent: the echo and any later user change stand.
    const before = writes.length;
    reportVolume(stateStore, 0.25);
    reportVolume(stateStore, 0.9);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.9, 5);
    expect(writes).toHaveLength(before + 2);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("clears the marker when the echo of its own write comes back", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);

    // The video reports its echo with last-bit noise, so the store does notify;
    // a level already within VOLUME_EPSILON clears the marker without a write.
    reportVolume(stateStore, 0.25 + VOLUME_EPSILON / 1000);
    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.4, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("stomps a user change inside the re-assert window exactly once", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });

    // An identical echo is swallowed by the store (same value, no notification),
    // so the marker is still armed and the first real change is re-asserted.
    reportVolume(stateStore, 0.25);
    reportVolume(stateStore, 0.9);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);

    reportVolume(stateStore, 0.9);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.9, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("never writes when the channel has no default", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    const writes = recordVolumeWrites(stateStore);
    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Unknown") });

    expect(writes).toStrictEqual([]);
    expect(readChannels(ctx)).toStrictEqual(["Unknown"]);

    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.4, 5);
    expect(writes).toStrictEqual([0.4]);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("re-arms for the new track when the track changes mid-window", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);
    setChannelDefault(ctx, "Loud", 0.9);

    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });
    stateStore.update({ track: track("two", "Loud") });

    expect(stateStore.get().playback.volume).toBeCloseTo(0.9, 5);

    // The armed level is the new track's, not the one Quiet left behind.
    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.9, 5);

    reportVolume(stateStore, 0.5);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.5, 5);

    // A track without a default replaces the marker with nothing.
    stateStore.update({ track: track("three", "NoDefault") });
    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.4, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("keeps the marker across a null track and spends it on the next report", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);

    const disposer = plugin.component?.(ctx);
    stateStore.update({ track: track("one", "Quiet") });

    // The video is torn down before it reports: track goes null.
    stateStore.update({ track: null });
    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.4, 5);

    // Same track, so no new start; the armed marker still covers its next report.
    stateStore.update({ track: track("one", "Quiet") });
    reportVolume(stateStore, 0.35);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("applies the default for the track that is already playing on enable", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Loud", 0.9);
    stateStore.update({ track: track("one", "Loud") });

    const writes = recordVolumeWrites(stateStore);
    const disposer = plugin.component?.(ctx);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.9, 5);
    expect(writes).toStrictEqual([0.9]);

    // Enable-mid-track arms the marker too, so the echo clears it.
    reportVolume(stateStore, 0.9 + VOLUME_EPSILON / 1000);
    reportVolume(stateStore, 0.3);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.3, 5);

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

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);

    // Marker spent by the re-assert, so the user level stands from here on.
    reportVolume(stateStore, 0.4);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.25, 5);

    const { playback } = stateStore.get();
    stateStore.update({ playback: { ...playback, volume: 0.8 } });
    stateStore.update({ track: track("one", "Quiet") });

    expect(stateStore.get().playback.volume).toBeCloseTo(0.8, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    stateStore.update({ track: track("two", "Quiet") });
    reportVolume(stateStore, 0.8);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.8, 5);

    await cleanup();
  });
});

describe("channel-defaults overlay", () => {
  it("stays closed at startup by default", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    await plugin.overlay?.(ctx);

    expect(overlays).toHaveLength(0);

    await cleanup();
  });

  it("lists played channels with their stored defaults when armed", async () => {
    const { cleanup, ctx, overlays, stateStore } =
      await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.25);
    stateStore.update({ track: track("one", "Quiet") });

    ctx.set("autoOpenPanel", true);
    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";

    expect(overlays[0]?.options.width).toBe(280);
    expect(overlays[0]?.options.height).toBe(200);
    expect(html).toContain('value="0.25"');
    expect(html).toContain("Quiet");
    expect(readDefaults(ctx)).toStrictEqual({ Quiet: 0.25 });

    await cleanup();
  });

  it("escapes channel names and says so when nothing was played", async () => {
    const { cleanup, ctx, overlays, stateStore } =
      await createTestContext(plugin);
    stateStore.update({ track: track("one", "<b>evil</b>") });

    ctx.set("autoOpenPanel", true);
    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";

    expect(html).toContain("&lt;b&gt;evil&lt;/b&gt;");

    await cleanup();

    const second = await createTestContext(plugin);
    second.ctx.set("autoOpenPanel", true);
    await plugin.overlay?.(second.ctx);

    expect(second.overlays[0]?.html()).toContain("No channels played yet.");

    await second.cleanup();
  });

  it("opens on demand and ignores a second request", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    // Reached the way the app reaches it: off the plugin's own definition.
    expect(() => {
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
    }).not.toThrow();
    expect(overlays).toHaveLength(1);

    await cleanup();
  });
});
