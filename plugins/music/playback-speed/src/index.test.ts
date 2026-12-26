import type { Track } from "@lounge/core";
import type { PluginContextDeps } from "@lounge/plugin-kit";
import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import { handlePanelCommand, SET_SPEED_ACTION } from "./commands";
import plugin, { OPEN_PANEL_ACTION } from "./index";
import { DEFAULT_RATE, MAX_RATE, MIN_RATE, RATE_STEP } from "./speed";
import { createTestContext } from "./test-support";

const track = (videoId: string): Track => ({
  author: "Channel",
  lengthSeconds: 200,
  thumbnails: [],
  title: `Track ${videoId}`,
  videoId,
});

/** A `ctx.playback` fake that records every rate the plugin asked for. */
const createPlaybackSeam = (): {
  readonly seam: NonNullable<PluginContextDeps["playback"]>;
  readonly rates: () => readonly number[];
} => {
  const rates: number[] = [];
  return {
    rates: () => rates,
    seam: {
      enterPip: () => {
        // Not this plugin's business.
      },
      setSpeed: (rate) => {
        rates.push(rate);
      },
    },
  };
};

describe("playback-speed definition", () => {
  it("publishes the contract id and defaults the rate to 1x", () => {
    expect(plugin.id).toBe("playback-speed");
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: { autoOpenPanel: false, defaultRate: DEFAULT_RATE },
      success: true,
    });
  });

  it("refuses rates outside 0.25..4", () => {
    const schema = plugin.config?.schema;

    expect(schema?.safeParse({ defaultRate: MIN_RATE }).success).toBe(true);
    expect(schema?.safeParse({ defaultRate: MAX_RATE }).success).toBe(true);
    expect(schema?.safeParse({ defaultRate: 0.2 }).success).toBe(false);
    expect(schema?.safeParse({ defaultRate: 4.1 }).success).toBe(false);
  });

  it("describes the default rate and the auto-open switch to the settings UI", () => {
    expect(describeSettings(plugin)).toStrictEqual({
      fields: [
        {
          key: "defaultRate",
          label: "Default playback speed",
          max: MAX_RATE,
          min: MIN_RATE,
          step: RATE_STEP,
          type: "number",
        },
        {
          key: "autoOpenPanel",
          label: "Open control panel automatically",
          type: "boolean",
        },
      ],
    });
  });
});

describe("playback-speed component", () => {
  it("applies the configured default when enabled, and remembers it", async () => {
    const playback = createPlaybackSeam();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playback.seam,
    });

    ctx.set("defaultRate", 1.5);
    plugin.component?.(ctx);

    expect(playback.rates()).toStrictEqual([1.5]);
    expect(ctx.get("rate")).toBe(1.5);

    await cleanup();
  });

  it("re-applies the default on a track start, replacing a panel preset", async () => {
    const playback = createPlaybackSeam();
    const { cleanup, ctx, stateStore } = await createTestContext(plugin, {
      playback: playback.seam,
    });

    plugin.component?.(ctx);
    handlePanelCommand(ctx, SET_SPEED_ACTION, 1.25);

    expect(playback.rates()).toStrictEqual([DEFAULT_RATE, 1.25]);

    stateStore.update({ track: track("one") });

    expect(playback.rates()).toStrictEqual([DEFAULT_RATE, 1.25, DEFAULT_RATE]);

    await cleanup();
  });

  it("sends nothing when the rate already in place is the default", async () => {
    const playback = createPlaybackSeam();
    const { cleanup, ctx, stateStore } = await createTestContext(plugin, {
      playback: playback.seam,
    });

    ctx.set("defaultRate", 1.5);
    plugin.component?.(ctx);
    stateStore.update({ track: track("one") });
    stateStore.update({ track: track("two") });

    // Enable sends once; every start at the same rate is already in place.
    expect(playback.rates()).toStrictEqual([1.5]);

    await cleanup();
  });

  it("does nothing at all without a playback seam", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    expect(plugin.component?.(ctx)).toBeUndefined();

    stateStore.update({ track: track("one") });

    expect(ctx.get("rate")).toBeUndefined();

    await cleanup();
  });

  it("stops following the store once disposed", async () => {
    const playback = createPlaybackSeam();
    const { cleanup, ctx, stateStore } = await createTestContext(plugin, {
      playback: playback.seam,
    });

    const dispose = plugin.component?.(ctx);
    if (typeof dispose === "function") {
      dispose();
    }

    stateStore.update({ track: track("one") });

    expect(playback.rates()).toStrictEqual([DEFAULT_RATE]);

    await cleanup();
  });
});

describe("playback-speed panel commands", () => {
  it("applies the preset the panel asked for and remembers it", async () => {
    const playback = createPlaybackSeam();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playback.seam,
    });

    handlePanelCommand(ctx, SET_SPEED_ACTION, 2);

    expect(playback.rates()).toStrictEqual([2]);
    expect(ctx.get("rate")).toBe(2);

    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const playback = createPlaybackSeam();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playback.seam,
    });

    expect(() => {
      handlePanelCommand(ctx, "set-pitch", 1);
    }).toThrow(/unknown action/u);
    expect(playback.rates()).toStrictEqual([]);

    await cleanup();
  });

  it("rejects anything outside the playback-rate range", async () => {
    const playback = createPlaybackSeam();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playback.seam,
    });

    for (const value of [0.2, 4.1, 0, Number.NaN, "1.5", null, undefined]) {
      expect(() => {
        handlePanelCommand(ctx, SET_SPEED_ACTION, value);
      }).toThrow(/0\.25\.\.4 playback rate/u);
    }

    expect(playback.rates()).toStrictEqual([]);

    await cleanup();
  });

  it("rejects the command when the host has no playback seam", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(() => {
      handlePanelCommand(ctx, SET_SPEED_ACTION, 2);
    }).toThrow(/no playback seam/u);

    await cleanup();
  });
});

describe("playback-speed panel", () => {
  it("stays closed at startup by default", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: createPlaybackSeam().seam,
    });

    await plugin.overlay?.(ctx);

    expect(overlays).toHaveLength(0);

    await cleanup();
  });

  it("offers the five presets and names the default when armed", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: createPlaybackSeam().seam,
    });

    ctx.set("autoOpenPanel", true);
    ctx.set("defaultRate", 1.25);
    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";
    for (const rate of [0.75, 1, 1.25, 1.5, 2]) {
      expect(html).toContain(`data-rate="${rate}"`);
    }

    expect(html).toContain("Each track starts at 1.25×.");

    await cleanup();
  });

  it("disables the presets when the host has no playback seam", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    ctx.set("autoOpenPanel", true);
    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";

    expect(html).toContain("disabled");
    expect(html).toContain("no playback seam");

    await cleanup();
  });

  it("opens on demand from the menu path and from the open-panel command", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: createPlaybackSeam().seam,
    });

    plugin.openPanel?.(ctx);

    expect(overlays).toHaveLength(1);

    // A second request is the panel that is already on screen, not an error.
    // Reached the way the app reaches it: off the plugin's own definition.
    expect(() => {
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
    }).not.toThrow();
    expect(overlays).toHaveLength(1);

    await cleanup();
  });
});
