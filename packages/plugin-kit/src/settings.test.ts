import { describe, expect, it } from "vitest";

import { describeSettings } from "./settings";
import type { PluginDefinition } from "./types";

const definition = (
  settings?: PluginDefinition["settings"]
): PluginDefinition => ({
  id: "settings-fixture",
  name: "Settings fixture",
  ...(settings === undefined ? {} : { settings }),
});

describe("describeSettings", () => {
  it("returns the plugin's descriptor", () => {
    const descriptor = {
      fields: [
        {
          key: "step",
          label: "Step",
          max: 0.1,
          min: 0.001,
          step: 0.001,
          type: "number",
        },
        { key: "enabled", label: "Enabled", type: "boolean" },
        { key: "name", label: "Name", type: "string" },
        {
          key: "mode",
          label: "Mode",
          options: [
            { label: "Fast", value: "fast" },
            { label: "Slow", value: "slow" },
          ],
          type: "select",
        },
      ],
    } as const;

    expect(describeSettings(definition(descriptor))).toBe(descriptor);
  });

  it("returns undefined when the plugin has no editable settings", () => {
    expect(describeSettings(definition())).toBeUndefined();
  });

  it("survives a JSON round-trip unchanged", () => {
    const descriptor = definition({
      fields: [{ key: "cap", label: "Cap", max: 1000, min: 1, type: "number" }],
    });

    const settings = describeSettings(descriptor);
    expect(structuredClone(settings)).toEqual(settings);
  });
});
