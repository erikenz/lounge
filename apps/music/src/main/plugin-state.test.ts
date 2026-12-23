import type { PluginDefinition } from "@lounge/plugin-kit";
import { INJECTION_WARNING } from "@lounge/plugin-kit";
import preciseVolume from "@lounge/plugin-precise-volume";
import sleepTimer from "@lounge/plugin-sleep-timer";
import vimMode from "@lounge/plugin-vim-mode";
import type { JsonValue } from "@lounge/store";
import { describe, expect, it, vi } from "vitest";

import { buildPluginState } from "./plugin-state";
import type { PluginConfigReader } from "./plugin-state";

/** Stored plugin config, keyed by plugin id: what the config store would hold. */
const configStore = (
  stored: Readonly<Record<string, JsonValue>> = {}
): PluginConfigReader => ({
  getPluginConfig: (pluginId) => stored[pluginId],
});

/** A store holding nothing: the first run, before any config was written. */
const emptyStore = configStore();

/** A definition is plain data, so a fake one needs no runtime at all. */
const definition = (
  overrides: Partial<PluginDefinition> & Pick<PluginDefinition, "id">
): PluginDefinition => ({
  name: overrides.id,
  ...overrides,
});

const ids = (state: ReturnType<typeof buildPluginState>): readonly string[] =>
  state.plugins.map((entry) => entry.id);

describe("buildPluginState", () => {
  it("lists every registered plugin in registration order, enabled or not", () => {
    const definitions = [
      definition({ id: "a", name: "Alpha" }),
      definition({ id: "b", name: "Beta" }),
      definition({ id: "c", name: "Gamma" }),
    ];

    const state = buildPluginState({
      configStore: emptyStore,
      definitions,
      enabled: ["b"],
    });

    expect(ids(state)).toStrictEqual(["a", "b", "c"]);
    expect(state.plugins.map((entry) => entry.enabled)).toStrictEqual([
      false,
      true,
      false,
    ]);
  });

  it("carries name, description, the settings descriptor and stored values through", () => {
    const state = buildPluginState({
      // Only `step` is stored: `mode` has no value, so it is left out rather
      // than sent as `undefined` for the window to render as "null".
      configStore: configStore({ "precise-volume": { step: 0.01 } }),
      definitions: [
        definition({
          description: "Fine-grained volume",
          id: "precise-volume",
          name: "Precise volume",
          settings: {
            fields: [
              {
                key: "step",
                label: "Adjustment step",
                max: 0.1,
                min: 0.001,
                step: 0.001,
                type: "number",
              },
              {
                key: "mode",
                label: "Mode",
                options: [{ label: "Exact", value: "exact" }],
                type: "select",
              },
            ],
          },
        }),
      ],
      enabled: [],
    });

    expect(state.plugins[0]).toStrictEqual({
      description: "Fine-grained volume",
      enabled: false,
      id: "precise-volume",
      name: "Precise volume",
      settings: {
        fields: [
          {
            key: "step",
            label: "Adjustment step",
            max: 0.1,
            min: 0.001,
            step: 0.001,
            type: "number",
          },
          {
            key: "mode",
            label: "Mode",
            options: [{ label: "Exact", value: "exact" }],
            type: "select",
          },
        ],
      },
      values: { step: 0.01 },
    });

    // A dotted field key is a nested config path, and a stored `null` is a value
    // the user can legitimately have: it is passed through, never dropped.
    const nested = buildPluginState({
      configStore: configStore({
        "channel-defaults": { channel: { name: null } },
      }),
      definitions: [
        definition({
          id: "channel-defaults",
          settings: {
            fields: [
              { key: "channel.name", label: "Channel", type: "string" },
              { key: "channel.absent", label: "Absent", type: "string" },
            ],
          },
        }),
      ],
      enabled: [],
    });

    expect(nested.plugins[0]?.values).toStrictEqual({ "channel.name": null });
  });

  it("carries a multi-select field and its stored array through", () => {
    const state = buildPluginState({
      configStore: configStore({
        "synced-lyrics": { knownLanguages: ["en", "es"] },
      }),
      definitions: [
        definition({
          id: "synced-lyrics",
          settings: {
            fields: [
              {
                key: "knownLanguages",
                label: "Languages you speak",
                options: [
                  { label: "English", value: "en" },
                  { label: "Spanish", value: "es" },
                ],
                type: "multi-select",
              },
            ],
          },
        }),
      ],
      enabled: [],
    });

    // The array survives both the wire schema and the stored-value read: the
    // dialog's listbox prefill depends on receiving it as JSON, not a joined
    // string.
    expect(state.plugins[0]?.values).toStrictEqual({
      knownLanguages: ["en", "es"],
    });
    expect(state.plugins[0]?.settings?.fields[0]).toStrictEqual({
      key: "knownLanguages",
      label: "Languages you speak",
      options: [
        { label: "English", value: "en" },
        { label: "Spanish", value: "es" },
      ],
      type: "multi-select",
    });
  });

  it("omits description, settings and values rather than sending undefined keys", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [definition({ id: "bare" })],
      enabled: ["bare"],
    });

    expect(state.plugins[0]).toStrictEqual({
      enabled: true,
      id: "bare",
      name: "bare",
    });
    expect(Object.hasOwn(state.plugins[0] ?? {}, "description")).toBe(false);
    expect(Object.hasOwn(state.plugins[0] ?? {}, "settings")).toBe(false);
    expect(Object.hasOwn(state.plugins[0] ?? {}, "values")).toBe(false);
  });

  it("carries the injection warning for a plugin that declares it", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [
        definition({
          capabilities: { dom: true },
          description: "Ambient glow behind the play bar",
          id: "ambient-glow",
          settings: { fields: [] },
        }),
      ],
      enabled: [],
    });

    expect(state.plugins[0]?.warning).toBe(INJECTION_WARNING);
    // A declared capability adds no settings: the warning is an honest label,
    // not an editor.
    expect(Object.hasOwn(state.plugins[0] ?? {}, "settings")).toBe(false);
  });

  it("marks a plugin that owns a panel and omits the flag for one that does not", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [
        definition({ id: "panel-owner", openPanel: () => null }),
        definition({ id: "plain" }),
      ],
      enabled: [],
    });

    expect(state.plugins[0]?.hasPanel).toBe(true);
    expect(Object.hasOwn(state.plugins[1] ?? {}, "hasPanel")).toBe(false);
  });

  it("omits the warning for a plain plugin", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [definition({ id: "plain" })],
      enabled: [],
    });

    expect(Object.hasOwn(state.plugins[0] ?? {}, "warning")).toBe(false);
  });

  it("omits settings for a descriptor that declares no fields", () => {
    const state = buildPluginState({
      configStore: configStore({ empty: { anything: 1 } }),
      definitions: [definition({ id: "empty", settings: { fields: [] } })],
      enabled: [],
    });

    expect(Object.hasOwn(state.plugins[0] ?? {}, "settings")).toBe(false);
    expect(Object.hasOwn(state.plugins[0] ?? {}, "values")).toBe(false);
  });

  it("drops a field the settings dialog cannot render instead of failing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => null);

    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [
        definition({
          id: "half-broken",
          // A plugin can declare anything; the dialog can only render four types.
          // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: a field type the settings dialog cannot render is exactly the case under test.
          settings: {
            fields: [
              { key: "mode", label: "Mode", type: "color" },
              { key: "size", label: "Size", type: "number" },
            ],
          } as unknown as PluginDefinition["settings"],
        }),
      ],
      enabled: [],
    });

    expect(
      state.plugins[0]?.settings?.fields.map((field) => field.key)
    ).toStrictEqual(["size"]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("reads a first-party plugin's real descriptor and its stored config", () => {
    const state = buildPluginState({
      configStore: configStore({ "precise-volume": { step: 0.02 } }),
      definitions: [preciseVolume],
      enabled: [],
    });

    expect(state.plugins[0]?.settings?.fields[0]).toMatchObject({
      key: "step",
      type: "number",
    });
    expect(state.plugins[0]?.values).toStrictEqual({ step: 0.02 });
    expect(state.plugins[0]?.defaults).toStrictEqual({
      autoOpenPanel: false,
      step: 0.01,
    });
  });

  it("ships each field's schema default so an empty store still shows real values", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [sleepTimer],
      enabled: [],
    });

    // Nothing was ever written: no stored values at all, but the schema default
    // the plugin runs with is still on the entry for the window to prefill.
    expect(state.plugins[0]?.values).toBeUndefined();
    expect(state.plugins[0]?.defaults).toStrictEqual({
      autoOpenPanel: false,
      defaultMinutes: 30,
    });
  });

  it("keeps stored values and schema defaults separate on the same entry", () => {
    const state = buildPluginState({
      configStore: configStore({ "sleep-timer": { defaultMinutes: 45 } }),
      definitions: [sleepTimer],
      enabled: [],
    });

    expect(state.plugins[0]?.values).toStrictEqual({ defaultMinutes: 45 });
    expect(state.plugins[0]?.defaults).toStrictEqual({
      autoOpenPanel: false,
      defaultMinutes: 30,
    });
  });

  it("reads dotted schema defaults too, as a nested plugin declares them", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [vimMode],
      enabled: [],
    });

    const defaults = state.plugins[0]?.defaults;
    expect(defaults?.hintAction).toBe("focus");
    expect(definitionsDefaultFor(state, "keymap.scrollDown")).toBe("j");
  });

  it("carries a startup failure message on the plugin that failed to start", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [
        definition({ id: "sleep-timer" }),
        definition({ id: "adblocker" }),
      ],
      enabled: ["adblocker"],
      startFailures: new Map([["sleep-timer", "setup threw"]]),
    });

    expect(state.plugins[0]?.failedToStart).toBe("setup threw");
    expect(state.plugins[0]?.enabled).toBe(false);
    expect(Object.hasOwn(state.plugins[1] ?? {}, "failedToStart")).toBe(false);
  });

  it("omits defaults when a plugin's schema gives none for its fields", () => {
    const state = buildPluginState({
      configStore: emptyStore,
      definitions: [
        definition({
          id: "no-schema",
          settings: {
            fields: [{ key: "mode", label: "Mode", type: "string" }],
          },
        }),
      ],
      enabled: [],
    });

    expect(Object.hasOwn(state.plugins[0] ?? {}, "defaults")).toBe(false);
  });
});

/** Reads one default off the first entry, keeping the assertion type-safe. */
const definitionsDefaultFor = (
  state: ReturnType<typeof buildPluginState>,
  key: string
): unknown => state.plugins[0]?.defaults?.[key];
