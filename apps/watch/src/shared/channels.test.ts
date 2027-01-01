import { describe, expect, it } from "vitest";

import { watchAppCommandSchema, watchChannels } from "./channels";

// oxlint-disable-next-line vitest/prefer-describe-function-title -- `watchChannels` is not a function; the rule's fix would pass a non-function as the description title.
describe("watchChannels", () => {
  it("declares the watch settings and update surface", () => {
    expect(Object.keys(watchChannels)).toStrictEqual([
      "video-event",
      "video-health",
      "state-snapshot",
      "playback-command",
      "transport-command",
      "plugin-command",
      "settings-command",
      "settings-dialog",
      "plugin-state",
      "update-state",
      "update-command",
      "update-toast-command",
      "app-state",
      "app-command",
      "theme-state",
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
        action: "set-resume-on-start",
        value: true,
      }).success
    ).toBe(true);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-resume-on-start",
        value: "yes",
      }).success
    ).toBe(false);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-custom-theme",
        value: false,
      }).success
    ).toBe(true);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-theme-mode",
        value: "light",
      }).success
    ).toBe(true);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-theme-mode",
        value: "auto",
      }).success
    ).toBe(false);
    expect(
      watchAppCommandSchema.safeParse({
        action: "set-language",
        value: "en",
        extra: 1,
      }).success
    ).toBe(false);
  });
});
