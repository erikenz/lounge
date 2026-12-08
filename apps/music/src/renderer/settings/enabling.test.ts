import type { PluginStateEntry } from "@lounge/ipc";
import { describe, expect, it } from "vitest";

import { toggleOutcome } from "./enabling";

const entry = (
  overrides: Partial<PluginStateEntry> & Pick<PluginStateEntry, "enabled">
): PluginStateEntry => ({
  id: "fixture",
  name: "Fixture",
  ...overrides,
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
