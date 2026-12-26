import { describe, expect, it } from "vitest";

import {
  configSchema,
  DEFAULT_CONFIG,
  readConfig,
  SAVED_OPACITY_OPTIONS,
  SYNC_INTERVAL_OPTIONS,
} from "./config";
import plugin from "./index";
import { PAGE_METHODS } from "./page-protocol";
import { readPageStrings } from "./strings";

describe("watch-later plugin definition", () => {
  it("declares a DOM-injecting plugin with localized capability", () => {
    expect(plugin.id).toBe("watch-later");
    expect(plugin.name).toBe("Watch Later");
    expect(plugin.capabilities).toStrictEqual({ dom: true });
    expect(plugin.component).toBeTypeOf("function");
  });

  it("exposes every mirror and page setting with the preset options", () => {
    const fields = plugin.settings?.fields ?? [];

    expect(fields.map((field) => field.key)).toStrictEqual([
      "syncOnStart",
      "syncIntervalMinutes",
      "requestsPerSecond",
      "enrichMetadata",
      "showHoverButton",
      "enhancePage",
      "dimSaved",
      "savedOpacity",
    ]);

    const interval = fields.find(
      (field) => field.key === "syncIntervalMinutes"
    );

    expect(interval?.type).toBe("select");
    expect(
      interval?.type === "select" ? interval.options.map((o) => o.value) : []
    ).toStrictEqual([...SYNC_INTERVAL_OPTIONS]);

    const opacity = fields.find((field) => field.key === "savedOpacity");

    expect(opacity?.type).toBe("select");
    expect(
      opacity?.type === "select" ? opacity.options.map((o) => o.value) : []
    ).toStrictEqual(SAVED_OPACITY_OPTIONS.map((option) => option.value));
  });

  it("reads defaults and tolerates stored values", () => {
    expect(configSchema.parse({})).toStrictEqual(DEFAULT_CONFIG);
    expect(readConfig({ get: () => null })).toStrictEqual(DEFAULT_CONFIG);

    const reader = {
      get: (path: string): unknown => {
        if (path === "syncIntervalMinutes") {
          return "60";
        }
        if (path === "savedOpacity") {
          return "0.5";
        }
        if (path === "requestsPerSecond") {
          return "2";
        }
        return null;
      },
    };

    expect(readConfig(reader)).toMatchObject({
      requestsPerSecond: 2,
      savedOpacity: "0.5",
      syncIntervalMinutes: "60",
    });
  });

  it("declares all page request methods and localized page strings", () => {
    expect(PAGE_METHODS).toContain("state");
    expect(PAGE_METHODS).toContain("session-index");
    expect(PAGE_METHODS).toContain("query");

    const strings = readPageStrings();

    expect(strings.button.save).toBe("Save to Watch Later");
    expect(strings.status.signedOut).toContain("Not signed in");
    expect(strings.filter.inProgress).toBe("Continue watching");
  });
});
