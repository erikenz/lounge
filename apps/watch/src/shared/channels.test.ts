import { describe, expect, it } from "vitest";

import { watchAppCommandSchema, watchChannels } from "./channels";

describe("watchChannels", () => {
  it("declares the watch settings surface and no updater channels", () => {
    expect(Object.keys(watchChannels)).toEqual([
      "video-event",
      "video-health",
      "state-snapshot",
      "playback-command",
      "transport-command",
      "plugin-command",
      "settings-command",
      "settings-dialog",
      "plugin-state",
      "app-state",
      "app-command",
      "subscription-command",
      "plugin-page-request",
      "plugin-page-event",
    ]);
  });

  it("accepts only the supported language tags and known app actions", () => {
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-language",
        value: "es",
      }).success
    ).toBe(true);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-language",
        value: "fr",
      }).success
    ).toBe(false);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-menu-auto-hide",
        value: true,
      }).success
    ).toBe(true);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-language",
        value: "en",
        extra: 1,
      }).success
    ).toBe(false);
  });
});
