import type { PluginStateEntry } from "@lounge/ipc";
import { describe, expect, it } from "vitest";

import { effectiveFieldValue, failedToStartLabel } from "./card";

const entry = (
  overrides: Partial<PluginStateEntry> = {}
): PluginStateEntry => ({
  id: "fixture",
  name: "Fixture",
  enabled: true,
  ...overrides,
});

describe("effectiveFieldValue", () => {
  it("prefers the stored value over the schema default", () => {
    expect(
      effectiveFieldValue(
        entry({ defaults: { minutes: 30 }, values: { minutes: 45 } }),
        "minutes"
      )
    ).toBe(45);
  });

  it("keeps a stored false, zero or empty string over the default", () => {
    expect(
      effectiveFieldValue(
        entry({
          defaults: { a: true, b: 30, c: "text" },
          values: { a: false, b: 0, c: "" },
        }),
        "a"
      )
    ).toBe(false);
    expect(
      effectiveFieldValue(entry({ defaults: { b: 30 }, values: { b: 0 } }), "b")
    ).toBe(0);
    expect(
      effectiveFieldValue(
        entry({ defaults: { c: "text" }, values: { c: "" } }),
        "c"
      )
    ).toBe("");
  });

  it("falls back to the schema default when nothing is stored", () => {
    expect(
      effectiveFieldValue(entry({ defaults: { minutes: 30 } }), "minutes")
    ).toBe(30);
    expect(
      effectiveFieldValue(
        entry({ defaults: { minutes: 30 }, values: { other: 1 } }),
        "minutes"
      )
    ).toBe(30);
  });

  it("returns undefined when neither stored nor default exists", () => {
    expect(effectiveFieldValue(entry(), "missing")).toBeUndefined();
  });
});

describe("failedToStartLabel", () => {
  it("returns a failed-to-start badge naming the reason", () => {
    expect(failedToStartLabel("setup threw")).toBe(
      "Failed to start: setup threw"
    );
    expect(failedToStartLabel("setup threw")).toContain("Failed to start");
  });

  it("renders no badge when the plugin started", () => {
    expect(failedToStartLabel(undefined)).toBeUndefined();
  });
});
