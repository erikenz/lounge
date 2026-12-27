import { describe, expect, it } from "vitest";

import { LOUNGE_UI_STYLES } from "./index";

describe(LOUNGE_UI_STYLES, () => {
  it("ships the shadcn theme tokens and component recipes", () => {
    for (const marker of [
      "--background:",
      "--primary:",
      "--radius:",
      ".lounge-ui-button",
      ".lounge-ui-input",
      ".lounge-ui-panel",
      ".lounge-ui-row",
      ".lounge-ui-scope",
    ]) {
      expect(LOUNGE_UI_STYLES).toContain(marker);
    }
  });

  it("stays safe to inject into a host page", () => {
    expect(LOUNGE_UI_STYLES).not.toContain(":root");
    expect(LOUNGE_UI_STYLES).not.toContain("http");
    expect(LOUNGE_UI_STYLES).not.toContain("*,:before");
  });
});
