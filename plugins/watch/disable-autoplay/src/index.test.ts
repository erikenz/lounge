import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describe, expect, it } from "vitest";

import plugin, {
  configSchema,
  DEFAULT_CONFIG,
  renderDisableAutoplayScript,
  renderDisableAutoplayTeardownScript,
} from "./index";

describe("disable-autoplay", () => {
  it("declares a DOM-injecting plugin with localized identity", () => {
    expect(plugin.id).toBe("disable-autoplay");
    expect(plugin.name).toBe("Disable autoplay");
    expect(plugin.capabilities).toStrictEqual({ dom: true });
    expect(plugin.component).toBeTypeOf("function");
  });

  it("exposes all four guard settings", () => {
    const keys = (plugin.settings?.fields ?? []).map((field) => field.key);

    expect(keys).toStrictEqual([
      "blockOnLoad",
      "blockOnNavigation",
      "enforceAutonav",
      "applyOnce",
    ]);
  });

  it("defaults to blocking load and navigation, enforcing the site toggle", () => {
    expect(DEFAULT_CONFIG).toStrictEqual({
      applyOnce: false,
      blockOnLoad: true,
      blockOnNavigation: true,
      enforceAutonav: true,
    });
    expect(configSchema.parse({})).toStrictEqual(DEFAULT_CONFIG);
  });

  it("serialises a self-contained install program with the config baked in", () => {
    const script = renderDisableAutoplayScript({
      ...DEFAULT_CONFIG,
      applyOnce: true,
    });

    expect(script).toContain("__loungeDisableAutoplayTeardown");
    expect(script).toContain("ARM_TIMEOUT_MS");
    expect(script).toContain('"applyOnce":true');
    expect(script).toContain(YOUTUBE_SELECTORS.watch.autonavToggleSelector);
    expect(script).toContain("lounge-player-command");
  });

  it("teardown calls whatever install registered", () => {
    expect(renderDisableAutoplayTeardownScript()).toContain(
      "window.__loungeDisableAutoplayTeardown()"
    );
  });
});
