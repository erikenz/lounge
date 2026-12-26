import type { PluginDefinition } from "@lounge/plugin-kit";
import type { JsonValue } from "@lounge/store";
import { describe, expect, it } from "vitest";

import { buildPluginState } from "./plugin-state";
import type { PluginConfigReader } from "./plugin-state";

const configStore = (
  stored: Readonly<Record<string, JsonValue>> = {}
): PluginConfigReader => ({
  getPluginConfig: (pluginId) => stored[pluginId],
});

const definition = (
  overrides: Partial<PluginDefinition> & Pick<PluginDefinition, "id">
): PluginDefinition => ({
  name: overrides.id,
  ...overrides,
});

describe(buildPluginState, () => {
  it("lists every registered plugin in order with its enabled flag", () => {
    const state = buildPluginState({
      configStore: configStore(),
      definitions: [
        definition({ id: "a", name: "Alpha" }),
        definition({ id: "b", name: "Beta" }),
      ],
      enabled: ["b"],
    });

    expect(
      state.plugins.map((entry) => [entry.id, entry.enabled])
    ).toStrictEqual([
      ["a", false],
      ["b", true],
    ]);
  });

  it("carries stored values, schema defaults and the localized injection warning", () => {
    const state = buildPluginState({
      configStore: configStore({ gestures: { volume: false } }),
      definitions: [
        definition({
          capabilities: { dom: true },
          id: "gestures",
          name: "Mouse gestures",
          settings: {
            fields: [
              {
                key: "volume",
                label: "Volume",
                type: "boolean",
              },
            ],
          },
        }),
      ],
      enabled: [],
    });

    const [entry] = state.plugins;

    expect(entry?.values).toStrictEqual({ volume: false });
    expect(entry?.warning).toContain("Injects into the page");
    expect(entry?.settings?.fields).toHaveLength(1);
  });
});
