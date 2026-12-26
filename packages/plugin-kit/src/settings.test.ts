import { describe, expect, it } from "vitest";

import { INJECTION_WARNING } from "./capabilities";
import { describeSettings, readSettingsDefaults } from "./settings";
import type { PluginDefinition } from "./types";

const definition = (
  settings?: PluginDefinition["settings"]
): PluginDefinition => ({
  id: "settings-fixture",
  name: "Settings fixture",
  ...(settings === undefined ? {} : { settings }),
});

describe(describeSettings, () => {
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

  it("carries the capability and the standard warning for an injecting plugin", () => {
    const descriptor = {
      fields: [{ key: "opacity", label: "Opacity", type: "number" }],
    } as const;

    expect(
      describeSettings({
        ...definition(descriptor),
        capabilities: { dom: true },
      })
    ).toStrictEqual({
      fields: descriptor.fields,
      injectsIntoPage: true,
      warning: INJECTION_WARNING,
    });
  });

  it("labels an injecting plugin that declares no settings", () => {
    // The warning belongs to the capability, not to the presence of a form: a
    // plugin whose state lives in its own panel is just as likely to break.
    expect(
      describeSettings({ ...definition(), capabilities: { dom: true } })
    ).toStrictEqual({
      fields: [],
      injectsIntoPage: true,
      warning: INJECTION_WARNING,
    });
  });

  it("leaves a plain plugin's descriptor untouched", () => {
    const descriptor = {
      fields: [{ key: "cap", label: "Cap", type: "number" }],
    } as const;

    const description = describeSettings({
      ...definition(descriptor),
      capabilities: { dom: false },
    });

    expect(description).toBe(descriptor);
    expect(description?.warning).toBeUndefined();
    expect(description?.injectsIntoPage).toBeUndefined();
  });

  it("survives a JSON round-trip unchanged", () => {
    const descriptor = definition({
      fields: [{ key: "cap", label: "Cap", max: 1000, min: 1, type: "number" }],
    });

    const settings = describeSettings(descriptor);

    expect(structuredClone(settings)).toStrictEqual(settings);
  });
});

describe(readSettingsDefaults, () => {
  const schemaWithDefaults = {
    safeParse: () => ({
      data: {
        defaultMinutes: 30,
        nested: { step: 0.01 },
        untouched: "still here",
      },
      success: true,
    }),
  };

  it("maps each editable field key, including nested paths, to its schema default", () => {
    const plugin: PluginDefinition = {
      config: { schema: schemaWithDefaults },
      id: "settings-fixture",
      name: "Settings fixture",
      settings: {
        fields: [
          { key: "defaultMinutes", label: "Minutes", type: "number" },
          { key: "nested.step", label: "Step", type: "number" },
          { key: "noDefault", label: "No default", type: "string" },
        ],
      },
    };

    expect(readSettingsDefaults(plugin)).toStrictEqual({
      defaultMinutes: 30,
      "nested.step": 0.01,
    });
  });

  it("returns no defaults for a plugin with no schema or no settings", () => {
    expect(
      readSettingsDefaults({ id: "no-schema", name: "No schema" })
    ).toStrictEqual({});
    expect(
      readSettingsDefaults({
        config: { schema: schemaWithDefaults },
        id: "no-settings",
        name: "No settings",
      })
    ).toStrictEqual({});
  });

  it("skips a malformed field key instead of failing the map", () => {
    const plugin: PluginDefinition = {
      config: { schema: schemaWithDefaults },
      id: "settings-fixture",
      name: "Settings fixture",
      settings: {
        fields: [
          { key: "__proto__.polluted", label: "Bad", type: "boolean" },
          { key: "defaultMinutes", label: "Minutes", type: "number" },
        ],
      },
    };

    expect(readSettingsDefaults(plugin)).toStrictEqual({
      defaultMinutes: 30,
    });
  });
});
