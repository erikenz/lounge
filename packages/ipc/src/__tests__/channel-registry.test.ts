import { describe, expect, it } from "vitest";
import { z } from "zod";

import type {
  InvocableChannelKeys,
  SubscribableChannelKeys,
} from "../channels";
import { defineChannels, loungeChannels } from "../channels";
import { IpcBridgeError } from "../errors";
import {
  stateSnapshotSchema,
  videoEventSchema,
  videoHealthSchema,
} from "../schemas";
import { emptySnapshot, sampleSnapshot } from "./fixtures";

describe("defineChannels", () => {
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

    expect(Object.keys(registry)).toEqual(["ping", "pong"]);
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

    expect(invocable).toBe("video-event");
    expect(subscribable).toBe("state-snapshot");
  });
});

describe("loungeChannels", () => {
  it("defines exactly the stage-2 channel set", () => {
    expect(Object.keys(loungeChannels)).toEqual([
      "video-event",
      "video-health",
      "state-snapshot",
    ]);
    expect(loungeChannels["video-event"].payload).toBe(videoEventSchema);
    expect(loungeChannels["video-health"].payload).toBe(videoHealthSchema);
    expect(loungeChannels["state-snapshot"].payload).toBe(stateSnapshotSchema);
    expect(loungeChannels["state-snapshot"].direction).toBe("main->renderer");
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
