import { describe, expect, it } from "vitest";

import { handlePanelCommand, NUDGE_ACTION } from "./commands";
import plugin from "./index";
import { writeVolume } from "./step";
import { createTestContext } from "./test-support";

describe("volume-step panel commands", () => {
  it("nudges the live level by the configured step, and the component mirrors it into config", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    const disposer = plugin.component?.(ctx);
    writeVolume(ctx, 0.5);

    handlePanelCommand(ctx, NUDGE_ACTION, 1);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.55, 5);
    expect(ctx.get<number>("volume")).toBeCloseTo(0.55, 5);

    handlePanelCommand(ctx, NUDGE_ACTION, -1);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.5, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("clamps at the top of the range instead of overshooting", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    writeVolume(ctx, 0.98);

    handlePanelCommand(ctx, NUDGE_ACTION, 1);

    expect(stateStore.get().playback.volume).toBe(1);
    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    expect(() => handlePanelCommand(ctx, "set-volume", 0.5)).toThrow(
      /unknown action/u
    );
    expect(stateStore.get().playback.volume).toBe(1);

    await cleanup();
  });

  it("rejects a direction that is not 1 or -1", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    for (const value of [0, 2, "up", null, undefined]) {
      expect(() => handlePanelCommand(ctx, NUDGE_ACTION, value)).toThrow(
        /must be 1 or -1/u
      );
    }
    expect(stateStore.get().playback.volume).toBe(1);

    await cleanup();
  });
});
