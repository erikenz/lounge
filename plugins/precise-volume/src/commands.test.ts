import { describe, expect, it } from "vitest";

import { handlePanelCommand, SET_VOLUME_ACTION } from "./commands";
import plugin from "./index";
import { createTestContext } from "./test-support";

describe("precise-volume panel commands", () => {
  it("applies the level the slider asked for, and the component mirrors it into config", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);
    const disposer = plugin.component?.(ctx);

    handlePanelCommand(ctx, SET_VOLUME_ACTION, 0.42);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.42, 5);
    expect(ctx.get<number>("volume")).toBeCloseTo(0.42, 5);

    if (typeof disposer === "function") {
      disposer();
    }
    await cleanup();
  });

  it("rounds the level to what the panel can display", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    handlePanelCommand(ctx, SET_VOLUME_ACTION, 0.4234);

    expect(stateStore.get().playback.volume).toBeCloseTo(0.42, 5);
    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    expect(() => handlePanelCommand(ctx, "set-mood", 0.5)).toThrow(
      /unknown action/u
    );
    expect(stateStore.get().playback.volume).toBe(1);

    await cleanup();
  });

  it("rejects anything that is not a 0..1 level", async () => {
    const { cleanup, ctx, stateStore } = await createTestContext(plugin);

    for (const value of [2, -0.5, Number.NaN, "0.5", null, undefined]) {
      expect(() => handlePanelCommand(ctx, SET_VOLUME_ACTION, value)).toThrow(
        /0\.\.1 level/u
      );
    }
    expect(stateStore.get().playback.volume).toBe(1);

    await cleanup();
  });
});
