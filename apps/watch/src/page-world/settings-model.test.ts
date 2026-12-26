import type { PluginStateEntry } from "@lounge/ipc";
import { describe, expect, it } from "vitest";

import {
  effectiveFieldValue,
  failedToStartLabel,
  formatNumber,
  toggleButtonLabel,
  toggleButtonTitle,
  toggleClassName,
  toggleOutcome,
} from "./settings-model";

const entry = (
  overrides: Partial<PluginStateEntry> & Pick<PluginStateEntry, "enabled">
): PluginStateEntry => ({
  id: "fixture",
  name: "Fixture",
  ...overrides,
});

describe("effectiveFieldValue", () => {
  it("prefers the stored value over the schema default", () => {
    expect(
      effectiveFieldValue(
        entry({
          defaults: { minutes: 30 },
          enabled: true,
          values: { minutes: 45 },
        }),
        "minutes"
      )
    ).toBe(45);
  });

  it("keeps a stored false, zero or empty string over the default", () => {
    expect(
      effectiveFieldValue(
        entry({
          defaults: { a: true, b: 30, c: "text" },
          enabled: true,
          values: { a: false, b: 0, c: "" },
        }),
        "a"
      )
    ).toBe(false);
    expect(
      effectiveFieldValue(
        entry({ defaults: { b: 30 }, enabled: true, values: { b: 0 } }),
        "b"
      )
    ).toBe(0);
    expect(
      effectiveFieldValue(
        entry({ defaults: { c: "text" }, enabled: true, values: { c: "" } }),
        "c"
      )
    ).toBe("");
  });

  it("falls back to the schema default when nothing is stored", () => {
    expect(
      effectiveFieldValue(
        entry({ defaults: { minutes: 30 }, enabled: true }),
        "minutes"
      )
    ).toBe(30);
    expect(
      effectiveFieldValue(
        entry({
          defaults: { minutes: 30 },
          enabled: true,
          values: { other: 1 },
        }),
        "minutes"
      )
    ).toBe(30);
  });

  it("returns undefined when neither stored nor default exists", () => {
    expect(
      effectiveFieldValue(entry({ enabled: true }), "missing")
    ).toBeUndefined();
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

describe("toggleOutcome", () => {
  it("arms the first click on a plugin that injects into the page", () => {
    expect(
      toggleOutcome(entry({ enabled: false, warning: "injects" }), false)
    ).toBe("arm");
  });

  it("enables it on the second click", () => {
    expect(
      toggleOutcome(entry({ enabled: false, warning: "injects" }), true)
    ).toBe("enable");
  });

  it("enables a plain plugin on the first click", () => {
    expect(toggleOutcome(entry({ enabled: false }), false)).toBe("enable");
  });

  it("disables without asking, capability or not", () => {
    expect(
      toggleOutcome(entry({ enabled: true, warning: "injects" }), true)
    ).toBe("disable");
    expect(toggleOutcome(entry({ enabled: true }), false)).toBe("disable");
  });
});

describe("toggle labels and classes", () => {
  it("names the armed second click and its warning tooltip", () => {
    const plain = entry({ enabled: false });

    expect(toggleButtonLabel(plain, false)).toBe("Disabled");
    expect(toggleButtonLabel(plain, true)).toBe("Confirm enable");
    expect(toggleButtonTitle(plain, true)).toContain("click again");
    expect(toggleClassName({ enabled: false, warning: "injects" }, true)).toBe(
      "toggle armed"
    );
    expect(toggleClassName(plain, true)).toBe("toggle");
  });

  it("shows an enabled plugin as Enabled with a disable tooltip", () => {
    const on = entry({ enabled: true });

    expect(toggleButtonLabel(on, false)).toBe("Enabled");
    expect(toggleButtonTitle(on, false)).toBe("Disable plugin");
    expect(toggleClassName({ enabled: true, warning: "injects" }, true)).toBe(
      "toggle on"
    );
  });
});

describe("formatNumber", () => {
  it("rounds to the precision of a fractional step", () => {
    expect(formatNumber(0.1 + 0.2, 0.001)).toBe("0.3");
    expect(formatNumber(1.2345, 0.01)).toBe("1.23");
  });

  it("leaves values alone when the step has no fractional precision", () => {
    expect(formatNumber(1.5, undefined)).toBe("1.5");
    expect(formatNumber(1.5, 1)).toBe("1.5");
  });
});
