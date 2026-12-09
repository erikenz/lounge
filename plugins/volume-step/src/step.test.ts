import { describe, expect, it } from "vitest";

import plugin, { OPEN_PANEL_ACTION } from "./index";
import {
  clampLevel,
  DEFAULT_STEP,
  readStep,
  readVolume,
  roundLevel,
  stepVolume,
  writeVolume,
} from "./step";
import { createTestContext } from "./test-support";

const setup = async () => {
  const harness = await createTestContext(plugin);
  const disposer = plugin.component?.(harness.ctx);
  return {
    ...harness,
    dispose: typeof disposer === "function" ? disposer : undefined,
  };
};

describe("step helpers", () => {
  it("keeps levels inside 0..1 and rounds to two decimals", () => {
    expect(clampLevel(1.4)).toBe(1);
    expect(clampLevel(-1)).toBe(0);
    expect(clampLevel(Number.NaN)).toBe(0);
    expect(roundLevel(0.1234)).toBe(0.12);
  });

  it("reads the configured step and falls back to the default", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(readStep(ctx)).toBe(DEFAULT_STEP);

    ctx.set("step", 0.2);
    expect(readStep(ctx)).toBe(0.2);

    await cleanup();
  });

  it("writes through the store and reads the same value back", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    expect(writeVolume(ctx, 0.33)).toBeCloseTo(0.33, 5);
    expect(readVolume(ctx)).toBeCloseTo(0.33, 5);
    expect(stateStore.get().playback.volume).toBeCloseTo(0.33, 5);

    await cleanup();
  });
});

describe("stepVolume", () => {
  it("moves by the configured step", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    ctx.set("step", 0.1);
    writeVolume(ctx, 0.4);

    expect(stepVolume(ctx, 1)).toBeCloseTo(0.5, 5);
    expect(stepVolume(ctx, -1)).toBeCloseTo(0.4, 5);
    expect(stateStore.get().playback.volume).toBeCloseTo(0.4, 5);

    await cleanup();
  });

  it("clamps at both ends", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    writeVolume(ctx, 0.98);

    expect(stepVolume(ctx, 1)).toBe(1);

    writeVolume(ctx, 0.02);
    expect(stepVolume(ctx, -1)).toBe(0);

    await cleanup();
  });
});

describe("volume-step plugin", () => {
  it("publishes the contract id and a valid schema", () => {
    expect(plugin.id).toBe("volume-step");
    expect(plugin.config?.schema?.safeParse({}).data).toEqual({
      autoOpenPanel: false,
      step: 0.05,
    });
    expect(plugin.config?.schema?.safeParse({ step: 0 }).success).toBe(false);
  });

  it("remembers the live level for the next panel", async () => {
    const { cleanup, ctx, dispose, stateStore } = await setup();

    writeVolume(ctx, 0.62);
    expect(ctx.get<number>("volume")).toBeCloseTo(0.62, 5);

    const { playback } = stateStore.get();
    stateStore.update({ playback: { ...playback, volume: 0.6204 } });
    expect(ctx.get<number>("volume")).toBeCloseTo(0.62, 5);

    dispose?.();
    writeVolume(ctx, 0.1);
    expect(ctx.get<number>("volume")).toBeCloseTo(0.62, 5);

    await cleanup();
  });

  it("opens nothing at startup by default", async () => {
    const { cleanup, ctx, overlays } = await setup();

    await plugin.overlay?.(ctx);

    expect(overlays).toHaveLength(0);

    await cleanup();
  });

  it("opens a 280x120 panel at the stored level when armed", async () => {
    const { cleanup, ctx, overlays } = await setup();

    ctx.set("autoOpenPanel", true);
    await plugin.overlay?.(ctx);

    expect(overlays[0]?.options.width).toBe(280);
    expect(overlays[0]?.options.height).toBe(120);
    expect(overlays[0]?.html()).toContain("100%");
    expect(overlays[0]?.html()).toContain(">+<");

    await cleanup();
  });

  it("opens the panel from the open-panel command, twice without a second window", async () => {
    const { cleanup, ctx, overlays } = await setup();

    // Reached the way the app reaches it: off the plugin's own definition.
    expect(() => {
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
    }).not.toThrow();
    expect(overlays).toHaveLength(1);

    await cleanup();
  });
});
