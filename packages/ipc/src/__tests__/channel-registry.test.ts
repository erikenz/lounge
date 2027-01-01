import { describe, expect, it } from "vitest";
import { z } from "zod";

import type {
  InvocableChannelKeys,
  SubscribableChannelKeys,
} from "../channels";
import { defineChannels, loungeChannels } from "../channels";
import { IpcBridgeError } from "../errors";
import {
  appCommandSchema,
  appStateSchema,
  playbackCommandSchema,
  pluginCommandSchema,
  pluginConfigWriteSchema,
  pluginStateSchema,
  settingsCommandSchema,
  settingsDialogCommandSchema,
  stateSnapshotSchema,
  themeStateSchema,
  transportCommandSchema,
  updateCommandSchema,
  updateStateSchema,
  subscriptionCommandSchema,
  updateToastCommandSchema,
  videoEventSchema,
  videoHealthSchema,
} from "../schemas";
import { emptySnapshot, sampleSnapshot } from "./fixtures";

describe(defineChannels, () => {
  it("freezes a registry keyed by channel name", () => {
    const registry = defineChannels([
      {
        channel: "ping",
        direction: "renderer->main",
        payload: z.strictObject({ n: z.int() }),
      },
      {
        channel: "pong",
        direction: "main->renderer",
        payload: z.strictObject({ n: z.int() }),
      },
    ]);

    expect(Object.keys(registry)).toStrictEqual(["ping", "pong"]);
    expect(Object.isFrozen(registry)).toBe(true);
    expect(registry.ping.direction).toBe("renderer->main");
  });

  it("refuses a duplicate channel name instead of letting the last one win", () => {
    expect(() =>
      defineChannels([
        {
          channel: "twice",
          direction: "renderer->main",
          payload: z.strictObject({}),
        },
        {
          channel: "twice",
          direction: "main->renderer",
          payload: z.strictObject({}),
        },
      ])
    ).toThrow(IpcBridgeError);
  });

  it("keeps directions available to the type level", () => {
    const invocable: InvocableChannelKeys<typeof loungeChannels> =
      "video-event";
    const subscribable: SubscribableChannelKeys<typeof loungeChannels> =
      "state-snapshot";
    const command: SubscribableChannelKeys<typeof loungeChannels> =
      "playback-command";

    expect(invocable).toBe("video-event");
    expect(subscribable).toBe("state-snapshot");
    expect(command).toBe("playback-command");
  });
});

// oxlint-disable-next-line vitest/prefer-describe-function-title -- `loungeChannels` is not a function; the rule's fix would pass a non-function as the description title.
describe("loungeChannels", () => {
  it("defines exactly the stage-5 channel set", () => {
    expect(Object.keys(loungeChannels)).toStrictEqual([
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
    ]);

    const payloads = [
      ["video-event", videoEventSchema],
      ["video-health", videoHealthSchema],
      ["state-snapshot", stateSnapshotSchema],
      ["playback-command", playbackCommandSchema],
      ["transport-command", transportCommandSchema],
      ["plugin-command", pluginCommandSchema],
      ["settings-command", settingsCommandSchema],
      ["settings-dialog", settingsDialogCommandSchema],
      ["plugin-state", pluginStateSchema],
      ["update-state", updateStateSchema],
      ["update-command", updateCommandSchema],
      ["update-toast-command", updateToastCommandSchema],
      ["app-state", appStateSchema],
      ["app-command", appCommandSchema],
      ["theme-state", themeStateSchema],
      ["subscription-command", subscriptionCommandSchema],
    ] as const;
    for (const [channel, schema] of payloads) {
      expect(loungeChannels[channel].payload).toBe(schema);
    }

    const directions = [
      ["state-snapshot", "main->renderer"],
      ["playback-command", "main->renderer"],
      ["transport-command", "main->renderer"],
      ["plugin-command", "renderer->main"],
      ["settings-command", "renderer->main"],
      ["settings-dialog", "main->renderer"],
      ["plugin-state", "main->renderer"],
      ["update-state", "main->renderer"],
      ["update-command", "renderer->main"],
      ["update-toast-command", "renderer->main"],
      ["app-state", "main->renderer"],
      ["app-command", "renderer->main"],
      ["theme-state", "main->renderer"],
      ["subscription-command", "renderer->main"],
    ] as const;
    for (const [channel, direction] of directions) {
      expect(loungeChannels[channel].direction).toBe(direction);
    }
  });
});

describe("settings dialog commands", () => {
  it("accepts only the open action", () => {
    expect(
      settingsDialogCommandSchema.safeParse({ action: "open" }).success
    ).toBe(true);

    for (const command of [
      { action: "close" },
      { action: "toggle" },
      {},
      { action: "open", pluginId: "sleep-timer" },
    ]) {
      expect(settingsDialogCommandSchema.safeParse(command).success).toBe(
        false
      );
    }
  });
});

describe("update schemas", () => {
  const release = {
    changelogUrl: "https://github.com/erikenz/lounge/releases/tag/v0.6.0",
    version: "0.6.0",
  };
  const state = {
    canUpdate: true,
    checkOnStart: true,
    currentVersion: "0.5.0",
    error: null,
    progressPercent: null,
    release: null,
    releasesUrl: "https://github.com/erikenz/lounge/releases",
    status: "idle" as const,
  };

  it("accepts an idle and a found-update state", () => {
    expect(updateStateSchema.safeParse(state).success).toBe(true);
    expect(
      updateStateSchema.safeParse({
        ...state,
        checkOnStart: false,
        progressPercent: 42,
        release,
        status: "downloading",
      }).success
    ).toBe(true);
  });

  it("refuses malformed release, progress and status fields", () => {
    expect(
      updateStateSchema.safeParse({
        ...state,
        release: { ...release, changelogUrl: "not a url" },
      }).success
    ).toBe(false);
    expect(
      updateStateSchema.safeParse({
        ...state,
        release: { ...release, version: "" },
      }).success
    ).toBe(false);
    expect(
      updateStateSchema.safeParse({ ...state, progressPercent: 101 }).success
    ).toBe(false);
    expect(
      updateStateSchema.safeParse({ ...state, status: "installing-now" })
        .success
    ).toBe(false);
  });

  it("accepts the settings actions and nothing else", () => {
    for (const command of [
      { action: "set-check-on-start", value: false },
      { action: "check" },
      { action: "install" },
      { action: "open-releases" },
    ]) {
      expect(updateCommandSchema.safeParse(command).success).toBe(true);
    }

    // The page-owned toast actions and malformed payloads stay off this channel.
    for (const command of [
      { action: "set-check-on-start" },
      { action: "set-check-on-start", value: "no" },
      { action: "changelog" },
      { action: "dismiss" },
      { action: "check", value: true },
      { action: "open-releases", url: "https://example.com" },
    ]) {
      expect(updateCommandSchema.safeParse(command).success).toBe(false);
    }
  });

  it("accepts exactly the two toast actions", () => {
    for (const command of [{ action: "install" }, { action: "changelog" }]) {
      expect(updateToastCommandSchema.safeParse(command).success).toBe(true);
    }

    for (const command of [
      { action: "dismiss" },
      { action: "set-check-on-start", value: true },
      { action: "install", url: "https://example.com" },
      {},
    ]) {
      expect(updateToastCommandSchema.safeParse(command).success).toBe(false);
    }
  });
});

describe("app settings schemas", () => {
  it("accepts the menu shape, appearance and theme preferences", () => {
    for (const state of [
      {
        customTheme: true,
        isMac: false,
        menuAutoHide: true,
        resumeOnStart: false,
        themeMode: "system",
      },
      {
        customTheme: false,
        isMac: true,
        menuAutoHide: false,
        resumeOnStart: true,
        themeMode: "dark",
      },
      {
        customTheme: true,
        isMac: false,
        menuAutoHide: false,
        resumeOnStart: false,
        themeMode: "light",
      },
    ]) {
      expect(appStateSchema.safeParse(state).success).toBe(true);
    }

    for (const state of [
      {},
      {
        customTheme: true,
        isMac: false,
        menuAutoHide: "yes",
        resumeOnStart: false,
        themeMode: "system",
      },
      {
        customTheme: true,
        isMac: false,
        menuAutoHide: true,
        resumeOnStart: false,
        themeMode: "auto",
      },
      {
        customTheme: true,
        isMac: false,
        menuAutoHide: true,
        resumeOnStart: "yes",
        themeMode: "system",
      },
      { customTheme: true, isMac: false, menuAutoHide: true },
      { autoHide: true },
    ]) {
      expect(appStateSchema.safeParse(state).success).toBe(false);
    }
  });

  it("accepts only the known app commands with valid values", () => {
    for (const command of [
      { action: "set-menu-auto-hide", value: true },
      { action: "set-resume-on-start", value: true },
      { action: "set-custom-theme", value: false },
      { action: "set-theme-mode", value: "system" },
      { action: "set-theme-mode", value: "dark" },
      { action: "set-theme-mode", value: "light" },
    ]) {
      expect(appCommandSchema.safeParse(command).success).toBe(true);
    }

    for (const command of [
      { action: "set-menu-auto-hide" },
      { action: "set-menu-auto-hide", value: "yes" },
      { action: "set-resume-on-start" },
      { action: "set-resume-on-start", value: "yes" },
      { action: "set-custom-theme", value: "yes" },
      { action: "set-theme-mode", value: "auto" },
      { action: "set-check-on-start", value: true },
      { action: "set-menu-auto-hide", value: true, extra: 1 },
    ]) {
      expect(appCommandSchema.safeParse(command).success).toBe(false);
    }
  });
});

describe("theme state schema", () => {
  it("accepts theme overrides restricted to the lounge namespace", () => {
    expect(
      themeStateSchema.safeParse({
        mode: "dark",
        source: "file",
        variables: {
          "--lounge-theme-background": "#1a1b26",
          "--lounge-theme-color-scheme": "dark",
        },
      }).success
    ).toBe(true);
    expect(
      themeStateSchema.safeParse({
        mode: "dark",
        source: "default",
        variables: {},
      }).success
    ).toBe(true);
  });

  it("rejects foreign variable names and malformed states", () => {
    for (const state of [
      {
        mode: "dark",
        source: "file",
        variables: { "--ytmusic-background": "#000" },
      },
      {
        mode: "dark",
        source: "file",
        variables: { "--lounge-theme-": "#000" },
      },
      { mode: "sepia", source: "file", variables: {} },
      { mode: "dark", source: "plugin", variables: {} },
      {
        mode: "dark",
        source: "file",
        variables: { "--lounge-theme-a": "" },
      },
      { mode: "dark", source: "file" },
    ]) {
      expect(themeStateSchema.safeParse(state).success).toBe(false);
    }
  });
});

describe("playback commands", () => {
  it("accepts every documented command variant", () => {
    const commands = [
      { type: "volume", value: 0 },
      { type: "volume", value: 1 },
      { type: "volume", value: 0.35 },
      { seconds: 0, type: "seek" },
      { seconds: 254.5, type: "seek" },
      { rate: 0.25, type: "speed" },
      { rate: 1, type: "speed" },
      { rate: 4, type: "speed" },
      { type: "pip" },
      { type: "next" },
      { type: "previous" },
    ];

    for (const command of commands) {
      expect(playbackCommandSchema.safeParse(command).success).toBe(true);
    }
  });

  it("rejects a volume outside the element's 0..1 range", () => {
    expect(
      playbackCommandSchema.safeParse({ type: "volume", value: -0.01 }).success
    ).toBe(false);
    expect(
      playbackCommandSchema.safeParse({ type: "volume", value: 1.01 }).success
    ).toBe(false);
    expect(
      playbackCommandSchema.safeParse({ type: "volume", value: Number.NaN })
        .success
    ).toBe(false);
  });

  it("rejects a playback rate outside [0.25, 4]", () => {
    for (const rate of [
      0.24,
      4.01,
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(
        playbackCommandSchema.safeParse({ rate, type: "speed" }).success
      ).toBe(false);
    }

    expect(playbackCommandSchema.safeParse({ type: "speed" }).success).toBe(
      false
    );
  });

  it("rejects a negative seek position", () => {
    expect(
      playbackCommandSchema.safeParse({ seconds: -1, type: "seek" }).success
    ).toBe(false);
  });

  it("rejects an unknown member and an unknown field (strict contract)", () => {
    expect(playbackCommandSchema.safeParse({ type: "stop" }).success).toBe(
      false
    );
    expect(
      playbackCommandSchema.safeParse({ seconds: 1, type: "seek", x: 1 })
        .success
    ).toBe(false);
    expect(
      playbackCommandSchema.safeParse({ type: "next", seconds: 1 }).success
    ).toBe(false);
    expect(
      playbackCommandSchema.safeParse({ type: "pip", rate: 2 }).success
    ).toBe(false);
  });
});

describe("transport commands", () => {
  it("accepts exactly the four transport actions", () => {
    for (const action of ["play", "pause", "next", "previous"]) {
      expect(transportCommandSchema.safeParse({ action }).success).toBe(true);
    }
  });

  it("rejects an unknown action and an extra field", () => {
    for (const command of [
      { action: "previoustrack" },
      { action: "nexttrack" },
      { action: "seek" },
      {},
      { action: "play", extra: true },
    ]) {
      expect(transportCommandSchema.safeParse(command).success).toBe(false);
    }
  });
});

describe("wire schemas", () => {
  it("accepts every documented video event variant", () => {
    const events = [
      { currentTime: 0, type: "play" },
      { currentTime: 3.5, type: "pause" },
      { currentTime: 3.5, type: "timeupdate" },
      { currentTime: 3.5, duration: 254, type: "timeupdate" },
      { type: "volumechange" },
      { type: "volumechange", volume: 0.4 },
      { currentTime: 42, type: "seeked" },
      { duration: 254, type: "loadedmetadata", videoId: "sampleVideoId01" },
      { type: "loadedmetadata" },
      { type: "freshStart" },
    ];

    for (const event of events) {
      expect(videoEventSchema.safeParse(event).success).toBe(true);
    }
  });

  it("rejects a video event that is not in the discriminated union", () => {
    expect(videoEventSchema.safeParse({ type: "seeked" }).success).toBe(false);
    expect(
      videoEventSchema.safeParse({ currentTime: -1, type: "play" }).success
    ).toBe(false);
    expect(
      videoEventSchema.safeParse({ type: "scrub", currentTime: 1 }).success
    ).toBe(false);
  });

  it("rejects a video event with an unknown field (strict contract)", () => {
    expect(
      videoEventSchema.safeParse({ currentTime: 1, extra: true, type: "play" })
        .success
    ).toBe(false);
  });

  it("accepts the documented snapshots", () => {
    expect(stateSnapshotSchema.safeParse(sampleSnapshot).success).toBe(true);
    expect(stateSnapshotSchema.safeParse(emptySnapshot).success).toBe(true);
    expect(
      stateSnapshotSchema.safeParse({
        ...sampleSnapshot,
        lyrics: { kind: "static", text: "no timing here" },
      }).success
    ).toBe(true);
  });

  it("rejects a playability that is not the mirrored shape", () => {
    expect(
      stateSnapshotSchema.safeParse({ ...sampleSnapshot, playability: "OK" })
        .success
    ).toBe(false);
    expect(
      stateSnapshotSchema.safeParse({
        ...sampleSnapshot,
        playability: { status: "OK" },
      }).success
    ).toBe(false);
  });

  it("rejects a snapshot missing a field or carrying an unknown one", () => {
    const { playback, ...withoutPlayback } = sampleSnapshot;

    expect(playback.duration).toBe(254);
    expect(stateSnapshotSchema.safeParse(withoutPlayback).success).toBe(false);
    expect(
      stateSnapshotSchema.safeParse({ ...sampleSnapshot, extra: 1 }).success
    ).toBe(false);
  });
});

describe("plugin commands", () => {
  it("accepts the generic envelope, with or without a value", () => {
    expect(
      pluginCommandSchema.safeParse({
        action: "set-volume",
        pluginId: "precise-volume",
        value: 0.42,
      }).success
    ).toBe(true);
    expect(
      pluginCommandSchema.safeParse({
        action: "nudge",
        pluginId: "volume-step",
        value: { direction: 1 },
      }).success
    ).toBe(true);
    expect(
      pluginCommandSchema.safeParse({
        action: "copy-and-mark",
        pluginId: "skip-clipboard",
      }).success
    ).toBe(true);
    expect(
      pluginCommandSchema.safeParse({
        pluginId: "channel-defaults",
        action: "set-channel-default",
        value: { author: "Quiet", volume: 0.25 },
      }).success
    ).toBe(true);
  });

  it("refuses an empty plugin id or action", () => {
    expect(
      pluginCommandSchema.safeParse({ action: "nudge", pluginId: "" }).success
    ).toBe(false);
    expect(
      pluginCommandSchema.safeParse({ action: "", pluginId: "volume-step" })
        .success
    ).toBe(false);
    expect(
      pluginCommandSchema.safeParse({ pluginId: "volume-step" }).success
    ).toBe(false);
  });

  it("refuses a value that is not JSON, and a field the contract does not know", () => {
    expect(
      pluginCommandSchema.safeParse({
        action: "nudge",
        pluginId: "volume-step",
        value: () => 1,
      }).success
    ).toBe(false);
    expect(
      pluginCommandSchema.safeParse({
        action: "nudge",
        pluginId: "volume-step",
        value: new Date(),
      }).success
    ).toBe(false);
    expect(
      pluginCommandSchema.safeParse({
        action: "nudge",
        pluginId: "volume-step",
        extra: true,
      }).success
    ).toBe(false);
  });

  it("keeps the config-write value to a non-empty path and a JSON value", () => {
    expect(
      pluginConfigWriteSchema.safeParse({ path: "volume", value: 0.5 }).success
    ).toBe(true);
    expect(
      pluginConfigWriteSchema.safeParse({ path: "", value: 0.5 }).success
    ).toBe(false);
    expect(pluginConfigWriteSchema.safeParse({ path: "volume" }).success).toBe(
      false
    );
    expect(
      pluginConfigWriteSchema.safeParse({ path: "volume", value: () => 1 })
        .success
    ).toBe(false);
    expect(
      pluginConfigWriteSchema.safeParse({
        path: "volume",
        value: 0.5,
        extra: 1,
      }).success
    ).toBe(false);
  });
});
