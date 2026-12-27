import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import { createTestContext } from "./test-support";
import { MAX_STEP, MIN_STEP } from "./volume";

describe("precise-volume settings", () => {
  it("describes the slider step to the settings UI and owns no auto-open", () => {
    expect(describeSettings(plugin)?.fields).toStrictEqual([
      {
        key: "step",
        label: "Adjustment step (slider)",
        max: MAX_STEP,
        min: MIN_STEP,
        step: MIN_STEP,
        type: "number",
      },
    ]);
    expect(plugin.overlay).toBeUndefined();
  });

  it("defaults the slider step to 0.01", () => {
    expect(plugin.config?.schema?.safeParse({}).data).toStrictEqual({
      step: 0.01,
    });
  });

  it("accepts every step the descriptor offers", () => {
    const schema = plugin.config?.schema;
    const field = describeSettings(plugin)?.fields[0];

    expect(field?.type).toBe("number");
    expect(schema?.safeParse({ step: MIN_STEP }).success).toBe(true);
    expect(schema?.safeParse({ step: MAX_STEP }).success).toBe(true);
    expect(schema?.safeParse({ step: MIN_STEP / 2 }).success).toBe(false);
  });

  it("renders the slider at the configured step", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    ctx.set("step", 0.05);
    plugin.openPanel?.(ctx);

    expect(overlays[0]?.html()).toContain('step="0.05"');

    await cleanup();
  });
});
