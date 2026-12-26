import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import { MAX_STEP, MIN_STEP, stepVolume, writeVolume } from "./step";
import { createTestContext } from "./test-support";

describe("volume-step settings", () => {
  it("describes the button step and the auto-open switch to the settings UI", () => {
    expect(describeSettings(plugin)).toStrictEqual({
      fields: [
        {
          key: "step",
          label: "Step size (± buttons)",
          max: MAX_STEP,
          min: MIN_STEP,
          step: MIN_STEP,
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

  it("accepts every step the descriptor offers", () => {
    const schema = plugin.config?.schema;

    expect(schema?.safeParse({ step: MIN_STEP }).success).toBe(true);
    expect(schema?.safeParse({ step: MAX_STEP }).success).toBe(true);
  });

  it("bakes the configured step into the panel when it opens", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    ctx.set("autoOpenPanel", true);
    ctx.set("step", 0.2);
    await plugin.overlay?.(ctx);

    expect(overlays[0]?.html()).toContain("const STEP=0.2;");

    await cleanup();
  });

  it("nudges by the configured step, not a baked constant", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    ctx.set("step", 0.2);
    writeVolume(ctx, 0.4);

    expect(stepVolume(ctx, 1)).toBeCloseTo(0.6, 5);

    await cleanup();
  });
});
