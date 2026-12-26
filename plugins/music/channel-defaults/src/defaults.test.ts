import { describe, expect, it } from "vitest";

import {
  applyChannelDefault,
  defaultFor,
  MAX_CHANNELS,
  readChannels,
  readDefaults,
  rememberChannel,
  setChannelDefault,
  writeVolume,
} from "./defaults";
import plugin from "./index";
import { createTestContext } from "./test-support";

describe("channel defaults store", () => {
  it("stores a default and clamps it into 0..1", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    setChannelDefault(ctx, "Nils Frahm", 0.4);
    setChannelDefault(ctx, "Loud", 1.7);

    expect(readDefaults(ctx)).toStrictEqual({ Loud: 1, "Nils Frahm": 0.4 });

    await cleanup();
  });

  it("ignores junk in the stored map and inherited keys", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    // A hand-edited config file bypasses the plugin schema entirely.
    ctx.configStore.setPluginConfig(plugin.id, {
      defaults: { Bad: "loud", Good: 0.3 },
    });
    const defaults = readDefaults(ctx);

    expect(defaults).toStrictEqual({ Good: 0.3 });
    expect(defaultFor(defaults, "Good")).toBe(0.3);
    expect(defaultFor(defaults, "constructor")).toBeUndefined();

    await cleanup();
  });
});

describe("played channels", () => {
  it("remembers each author once, in first-seen order", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    rememberChannel(ctx, "A");
    rememberChannel(ctx, "B");
    rememberChannel(ctx, "A");

    expect(readChannels(ctx)).toStrictEqual(["A", "B"]);

    await cleanup();
  });

  it("caps the list at the newest entries", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    for (let index = 0; index < MAX_CHANNELS + 3; index += 1) {
      rememberChannel(ctx, `channel-${index}`);
    }

    const channels = readChannels(ctx);

    expect(channels).toHaveLength(MAX_CHANNELS);
    expect(channels.at(-1)).toBe(`channel-${MAX_CHANNELS + 2}`);

    await cleanup();
  });
});

describe(applyChannelDefault, () => {
  it("writes the default through the store when the level differs", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    setChannelDefault(ctx, "Quiet", 0.2);

    expect(applyChannelDefault(ctx, "Quiet")).toBe(true);
    expect(stateStore.get().playback.volume).toBeCloseTo(0.2, 5);

    await cleanup();
  });

  it("does nothing without a default or when the level already matches", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    expect(applyChannelDefault(ctx, "Unknown")).toBe(false);

    setChannelDefault(ctx, "Quiet", 0.2);
    writeVolume(ctx, 0.2);

    expect(applyChannelDefault(ctx, "Quiet")).toBe(false);
    expect(stateStore.get().playback.volume).toBeCloseTo(0.2, 5);

    await cleanup();
  });
});
