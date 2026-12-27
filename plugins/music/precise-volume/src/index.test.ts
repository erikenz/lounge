import { Script } from "node:vm";

import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describe, expect, it, vi } from "vitest";

import plugin, { OPEN_PANEL_ACTION } from "./index";
import {
  renderPreciseVolumeScript,
  renderPreciseVolumeTeardownScript,
} from "./script";
import { createTestContext } from "./test-support";
import { writeVolume } from "./volume";

/** Runs the component exactly as the kit does: run it, keep its disposer. */
const runComponent = async () => {
  const harness = await createTestContext(plugin);
  const disposer = plugin.component?.(harness.ctx);
  const dispose = typeof disposer === "function" ? disposer : undefined;
  return { ...harness, dispose };
};

describe("precise-volume definition", () => {
  it("publishes the contract id and a config schema", () => {
    expect(plugin.id).toBe("precise-volume");
    expect(plugin.name.length).toBeGreaterThan(0);
    expect(plugin.config?.schema).toBeDefined();
  });

  it("defaults the step to 0.01 and rejects out-of-range steps", () => {
    const parsed = plugin.config?.schema?.safeParse({});

    expect(parsed?.success).toBe(true);
    expect(parsed?.data).toStrictEqual({ step: 0.01 });
    expect(plugin.config?.schema?.safeParse({ step: 2 }).success).toBe(false);
  });
});

describe("precise-volume component", () => {
  it("applies the remembered level through the store writer on enable", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    expect(stateStore.get().playback.volume).toBe(1);

    ctx.set("volume", 0.42);
    const disposer = plugin.component?.(ctx);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.42, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("remembers the live level when another writer moves it", async () => {
    const { cleanup, ctx, dispose, stateStore } = await runComponent();

    writeVolume(ctx, 0.74);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.74, 5);
    expect(ctx.get("volume")).toBeCloseTo(0.74, 5);

    dispose?.();
    await cleanup();
  });

  it("ignores changes below the stored precision", async () => {
    const { cleanup, ctx, dispose, stateStore } = await runComponent();
    writeVolume(ctx, 0.5);
    const setter = vi.spyOn(ctx, "set");

    // Rounds to the same 0.5, so nothing is persisted.
    const { playback } = stateStore.get();
    stateStore.update({ playback: { ...playback, volume: 0.5004 } });

    expect(setter).not.toHaveBeenCalled();

    // A whole panel step does move the stored value.
    stateStore.update({ playback: { ...playback, volume: 0.52 } });

    expect(setter).toHaveBeenCalledOnce();
    expect(ctx.get("volume")).toBeCloseTo(0.52, 5);

    dispose?.();
    await cleanup();
  });

  it("stops listening once disposed", async () => {
    const { cleanup, ctx, dispose } = await runComponent();

    dispose?.();
    writeVolume(ctx, 0.31);

    expect(ctx.get("volume")).toBeUndefined();

    await cleanup();
  });
});

describe("precise-volume in-page control", () => {
  it("injects the volume script, re-injects on step changes and tears down", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const injects: string[] = [];
    const withInject: typeof ctx = {
      ...ctx,
      inject: {
        page: (script: string) => {
          injects.push(script);
          return Promise.resolve();
        },
      },
    };

    const dispose = plugin.component?.(withInject);

    expect(plugin.capabilities).toStrictEqual({ dom: true });
    expect(injects).toHaveLength(1);
    expect(injects[0]).toContain("precise-volume");

    withInject.set("step", 0.05);

    expect(injects).toHaveLength(2);

    if (typeof dispose === "function") {
      dispose();
    }

    expect(injects.at(-1)).toContain("__loungePreciseVolume");

    await cleanup();
  });
});

describe("precise-volume overlay", () => {
  it("opens one 280x120 panel rendered at the live level on demand", async () => {
    const { cleanup, ctx, overlays, stateStore } = await runComponent();
    const { playback } = stateStore.get();
    stateStore.update({ playback: { ...playback, volume: 0.5 } });

    plugin.openPanel?.(ctx);

    expect(overlays).toHaveLength(1);
    expect(overlays[0]?.options.width).toBe(280);
    expect(overlays[0]?.options.height).toBe(120);
    expect(overlays[0]?.html()).toContain('step="0.01"');
    expect(overlays[0]?.html()).toContain('value="0.5"');
    expect(overlays[0]?.html()).toContain("Precise volume");

    await cleanup();
  });
});

describe("precise-volume panel open", () => {
  it("opens the panel on demand, with the config off", async () => {
    const { cleanup, ctx, overlays } = await runComponent();

    plugin.openPanel?.(ctx);

    expect(overlays).toHaveLength(1);

    await cleanup();
  });

  it("opens from the open-panel command and tolerates a second request", async () => {
    const { cleanup, ctx, overlays } = await runComponent();

    // Reached the way the app reaches it: off the plugin's own definition.
    expect(() => {
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
    }).not.toThrow();
    expect(overlays).toHaveLength(1);

    await cleanup();
  });
});

describe("precise-volume script", () => {
  it("renders parseable install and teardown scripts", () => {
    for (const script of [
      renderPreciseVolumeScript(0.01),
      renderPreciseVolumeTeardownScript(),
    ]) {
      expect(() => new Script(script)).not.toThrow();
    }

    expect(renderPreciseVolumeScript(0.05)).toContain("0.05");
    expect(renderPreciseVolumeScript(0.05)).toContain(
      YOUTUBE_SELECTORS.music.volumeSliderFallbacks[2]
    );
  });
});
