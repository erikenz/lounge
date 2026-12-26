import { describe, expect, it } from "vitest";

import {
  configSchema,
  DEFAULT_CONFIG,
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_MODES,
} from "./config";
import { sponsorBlockExtension } from "./extension";
import plugin from "./index";

describe("sponsorblock plugin definition", () => {
  it("declares a localized plugin with mode, categories and API settings", () => {
    expect(plugin.id).toBe("sponsorblock");
    expect(plugin.name).toBe("SponsorBlock");
    expect(plugin.capabilities).toBeUndefined();

    const fields = plugin.settings?.fields ?? [];

    expect(fields.map((field) => field.key)).toStrictEqual([
      "mode",
      "categories",
      "apiURL",
    ]);

    const mode = fields.find((field) => field.key === "mode");

    expect(
      mode?.type === "select" ? mode.options.map((o) => o.value) : []
    ).toStrictEqual([...SPONSORBLOCK_MODES]);

    const categories = fields.find((field) => field.key === "categories");

    expect(
      categories?.type === "multi-select"
        ? categories.options.map((o) => o.value)
        : []
    ).toStrictEqual([...SPONSORBLOCK_CATEGORIES]);
  });

  it("pins the official extension release by tag and SHA-256", () => {
    expect(sponsorBlockExtension.pinnedTag).toBe("6.1.7");
    expect(sponsorBlockExtension.sha256).toHaveLength(64);
    expect(sponsorBlockExtension.assetName).toBe("ChromeExtension.zip");
    expect(sponsorBlockExtension.shim).toContain("storage");
  });

  it("defaults to the official extension and all categories with no consent yet", () => {
    expect(configSchema.parse({})).toStrictEqual(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG).toMatchObject({
      consentGiven: false,
      mode: "extension",
    });
    expect(DEFAULT_CONFIG.categories).toStrictEqual([
      ...SPONSORBLOCK_CATEGORIES,
    ]);
  });
});
