import { describe, expect, it } from "vitest";

import { pluginStateSchema, settingsCommandSchema } from "../schemas";

/** The settings contract: what the dialog sends, and what it renders. */
// oxlint-disable-next-line vitest/prefer-describe-function-title -- `settingsCommandSchema` is not a function; the rule's fix would pass a non-function as the description title.
describe("settingsCommandSchema", () => {
  it("accepts every action with the fields that action needs", () => {
    const commands = [
      { action: "enable", pluginId: "precise-volume" },
      { action: "disable", pluginId: "precise-volume" },
      { action: "open-panel", pluginId: "sleep-timer" },
      { action: "reset-config", pluginId: "precise-volume" },
      {
        action: "set-config",
        path: "step",
        pluginId: "precise-volume",
        value: 0.01,
      },
    ];

    for (const command of commands) {
      expect(settingsCommandSchema.safeParse(command).success).toBe(true);
    }
  });

  it("lets any JSON value survive the envelope", () => {
    const values = [
      0.5,
      0,
      true,
      false,
      "panel",
      null,
      [1, "two", false],
      { nested: { deeper: [1, 2] } },
    ];

    for (const value of values) {
      const parsed = settingsCommandSchema.safeParse({
        action: "set-config",
        path: "channel.defaults",
        pluginId: "channel-defaults",
        value,
      });

      expect(parsed.success).toBe(true);
    }
  });

  it("keeps the payload when value is omitted", () => {
    const parsed = settingsCommandSchema.safeParse({
      action: "enable",
      pluginId: "precise-volume",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data).toStrictEqual({
      action: "enable",
      pluginId: "precise-volume",
    });
  });

  it("rejects an action it does not implement", () => {
    expect(
      settingsCommandSchema.safeParse({ action: "reload", pluginId: "x" })
        .success
    ).toBe(false);
    // Panel actions are a different channel; a settings command is not one.
    expect(
      settingsCommandSchema.safeParse({
        action: "set-volume",
        pluginId: "precise-volume",
        value: 0.5,
      }).success
    ).toBe(false);
  });

  it("rejects a missing, empty or non-string plugin id", () => {
    for (const pluginId of [undefined, "", 42]) {
      expect(
        settingsCommandSchema.safeParse({ action: "enable", pluginId }).success
      ).toBe(false);
    }
  });

  it("rejects an empty path and a config value that is not JSON", () => {
    expect(
      settingsCommandSchema.safeParse({
        action: "set-config",
        path: "",
        pluginId: "precise-volume",
        value: 1,
      }).success
    ).toBe(false);
    expect(
      settingsCommandSchema.safeParse({
        action: "set-config",
        path: "step",
        pluginId: "precise-volume",
        value: () => 1,
      }).success
    ).toBe(false);
    expect(
      settingsCommandSchema.safeParse({
        action: "set-config",
        path: "step",
        pluginId: "precise-volume",
        value: new Date(0),
      }).success
    ).toBe(false);
  });

  it("rejects a field the contract does not know about", () => {
    expect(
      settingsCommandSchema.safeParse({
        action: "enable",
        pluginId: "precise-volume",
        restart: true,
      }).success
    ).toBe(false);
  });

  it("carries the warning confirmation as a boolean or not at all", () => {
    const parsed = settingsCommandSchema.safeParse({
      action: "enable",
      confirmedWarning: true,
      pluginId: "precise-volume",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.data).toStrictEqual({
      action: "enable",
      confirmedWarning: true,
      pluginId: "precise-volume",
    });
    expect(
      settingsCommandSchema.safeParse({
        action: "enable",
        confirmedWarning: "yes",
        pluginId: "precise-volume",
      }).success
    ).toBe(false);
  });
});

// oxlint-disable-next-line vitest/prefer-describe-function-title -- `pluginStateSchema` is not a function; the rule's fix would pass a non-function as the description title.
describe("pluginStateSchema", () => {
  const numberField = {
    key: "step",
    label: "Adjustment step",
    max: 0.1,
    min: 0.001,
    step: 0.001,
    type: "number",
  };

  it("accepts a plugin with no settings descriptor", () => {
    const parsed = pluginStateSchema.safeParse({
      plugins: [{ enabled: true, id: "volume-step", name: "Volume step" }],
    });

    expect(parsed.success).toBe(true);
  });

  it("accepts a plugin with a description, one field per type, its values and defaults", () => {
    const parsed = pluginStateSchema.safeParse({
      plugins: [
        {
          defaults: { mode: "exact", step: 0.01 },
          description: "Fine-grained volume",
          enabled: false,
          id: "precise-volume",
          name: "Precise volume",
          settings: {
            fields: [
              numberField,
              { key: "remember", label: "Remember", type: "boolean" },
              { key: "label", label: "Label", type: "string" },
              {
                key: "mode",
                label: "Mode",
                options: [
                  { label: "Exact", value: "exact" },
                  { label: "Rounded", value: "rounded" },
                ],
                type: "select",
              },
              {
                key: "languages",
                label: "Languages",
                options: [
                  { label: "English", value: "en" },
                  { label: "Spanish", value: "es" },
                ],
                type: "multi-select",
              },
            ],
          },
          // The current value of each field, straight from the config store.
          values: {
            languages: ["en", "es"],
            mode: "exact",
            step: 0.01,
          },
        },
      ],
    });

    expect(parsed.success).toBe(true);
  });

  it("accepts a number field with no range at all", () => {
    expect(
      pluginStateSchema.safeParse({
        plugins: [
          {
            enabled: true,
            id: "volume-step",
            name: "Volume step",
            settings: {
              fields: [{ key: "size", label: "Size", type: "number" }],
            },
          },
        ],
      }).success
    ).toBe(true);
  });

  it("rejects a field type the window cannot render", () => {
    for (const type of ["color", "range", "textarea", "multiselect"]) {
      expect(
        pluginStateSchema.safeParse({
          plugins: [
            {
              enabled: true,
              id: "precise-volume",
              name: "Precise volume",
              settings: { fields: [{ key: "a", label: "A", type }] },
            },
          ],
        }).success
      ).toBe(false);
    }
  });

  it("rejects a field without a key or label", () => {
    for (const field of [
      { label: "No key", type: "boolean" },
      { key: "no-label", type: "boolean" },
      { key: "", label: "Empty key", type: "boolean" },
    ]) {
      expect(
        pluginStateSchema.safeParse({
          plugins: [
            {
              enabled: true,
              id: "precise-volume",
              name: "Precise volume",
              settings: { fields: [field] },
            },
          ],
        }).success
      ).toBe(false);
    }
  });

  it("rejects a select with no options and a non-positive step", () => {
    const entries = [
      { key: "mode", label: "Mode", options: [], type: "select" },
      { key: "mode", label: "Mode", options: [], type: "multi-select" },
      { ...numberField, step: 0 },
      { ...numberField, step: -0.01 },
    ];

    for (const field of entries) {
      expect(
        pluginStateSchema.safeParse({
          plugins: [
            {
              enabled: true,
              id: "precise-volume",
              name: "Precise volume",
              settings: { fields: [field] },
            },
          ],
        }).success
      ).toBe(false);
    }
  });

  it("accepts the panel-opener flag and rejects a non-boolean one", () => {
    expect(
      pluginStateSchema.safeParse({
        plugins: [
          {
            enabled: true,
            hasPanel: true,
            id: "sleep-timer",
            name: "Sleep timer",
          },
        ],
      }).success
    ).toBe(true);
    expect(
      pluginStateSchema.safeParse({
        plugins: [
          {
            enabled: true,
            hasPanel: "yes",
            id: "sleep-timer",
            name: "Sleep timer",
          },
        ],
      }).success
    ).toBe(false);
  });

  it("accepts a failed-start reason and rejects an empty one", () => {
    expect(
      pluginStateSchema.safeParse({
        plugins: [
          {
            enabled: false,
            failedToStart: "setup threw",
            id: "sleep-timer",
            name: "Sleep timer",
          },
        ],
      }).success
    ).toBe(true);
    expect(
      pluginStateSchema.safeParse({
        plugins: [
          {
            enabled: false,
            failedToStart: "",
            id: "sleep-timer",
            name: "Sleep timer",
          },
        ],
      }).success
    ).toBe(false);
  });

  it("accepts the injection warning a capability plugin carries", () => {
    const parsed = pluginStateSchema.safeParse({
      plugins: [
        {
          enabled: false,
          id: "ambient-glow",
          name: "Ambient glow",
          warning:
            "Injects into the page — more likely to break when YouTube changes.",
        },
      ],
    });

    expect(parsed.success).toBe(true);
  });

  it("rejects an unknown key on a plugin entry", () => {
    expect(
      pluginStateSchema.safeParse({
        plugins: [
          {
            enabled: true,
            id: "precise-volume",
            name: "Precise volume",
            currentValues: { step: 0.01 },
          },
        ],
      }).success
    ).toBe(false);
  });
});
