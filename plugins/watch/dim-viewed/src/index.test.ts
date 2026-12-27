import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describe, expect, it } from "vitest";

import plugin, {
  DEFAULT_CONFIG,
  LEVEL_OPACITY,
  renderDimViewedScript,
  renderDimViewedTeardownScript,
} from "./index";

describe("dim-viewed", () => {
  it("declares a DOM-injecting plugin with one level select", () => {
    expect(plugin.id).toBe("dim-viewed");
    expect(plugin.name).toBe("Dim viewed videos");
    expect(plugin.capabilities).toStrictEqual({ dom: true });

    const field = plugin.settings?.fields[0];

    expect(field?.type).toBe("select");
    expect(field?.type === "select" ? field.options : []).toStrictEqual([
      { label: "Slight", value: "slight" },
      { label: "Medium", value: "medium" },
      { label: "Strong", value: "strong" },
    ]);
  });

  it("maps the three levels to decreasing opacities", () => {
    expect(LEVEL_OPACITY).toStrictEqual({
      medium: 0.45,
      slight: 0.7,
      strong: 0.25,
    });
    expect(DEFAULT_CONFIG).toStrictEqual({ level: "medium" });
  });

  it("serialises both the watched-threshold rule and opacity", () => {
    const script = renderDimViewedScript({
      level: "strong",
      opacity: LEVEL_OPACITY.strong,
    });

    expect(script).toContain("__loungeDimViewedTeardown");
    expect(script).toContain("THRESHOLDS");
    expect(script).toContain('"opacity":0.25');
    expect(script).toContain("lounge-dv-viewed");
    expect(script).toContain(YOUTUBE_SELECTORS.watch.watchedBadgeSelector);
  });

  it("teardown calls the registered disposer", () => {
    expect(renderDimViewedTeardownScript()).toContain(
      "window.__loungeDimViewedTeardown()"
    );
  });
});
