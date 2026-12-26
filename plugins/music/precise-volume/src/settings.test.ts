import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import { createTestContext } from "./test-support";
import { MAX_STEP, MIN_STEP } from "./volume";

describe("precise-volume settings", () => {
  it("describes the slider step and the auto-open switch to the settings UI", () => {
    expect(describeSettings(plugin)).toStrictEqual({
      fields: [
        {
          key: "step",
          label: "Adjustment step (slider)",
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

  it("leaves the panel closed at startup unless the switch is on", () => {
    const data = plugin.config?.schema?.safeParse({}).data;

    expect(data).toMatchObject({ autoOpenPanel: false });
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

    ctx.set("autoOpenPanel", true);
    ctx.set("step", 0.05);
    await plugin.overlay?.(ctx);

    expect(overlays[0]?.html()).toContain('step="0.05"');

    await cleanup();
  });
});
