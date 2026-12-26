import type { VideoEventPayload } from "@lounge/core";
import {
  stateSnapshotSchema,
  trackSchema,
  videoEventSchema,
} from "@lounge/ipc";
import { afterEach, describe, expect, it } from "vitest";

import type { FixtureFamily } from "./fixtures";
import { loadFixture, loadFixtureJson } from "./fixtures";
import type { Harness } from "./support/harness";
import { createHarness } from "./support/harness";
import {
  BROWSE_URL,
  GET_LYRICS_URL,
  GET_TRANSCRIPT_URL,
  HEARTBEAT_URL,
  NEXT_CONTINUATION_URL,
  NEXT_URL,
  PLAYER_URL,
} from "./support/urls";
import {
  toWireLyrics,
  toWireSnapshot,
  toWireVideoEvents,
} from "./support/wire";

/**
 * Cross-package contract tests: `@lounge/core`'s state snapshots must validate
 * against `@lounge/ipc`'s zod schemas.
 *
 * Nothing here is allowed to "fix" a mismatch by relaxing a schema — the schemas
 * belong to other packages. A divergence is pinned by a test that names the exact
 * path and fixture, and reported as a blocker.
 */

const openHarnesses: Harness[] = [];

const open = (): Harness => {
  const harness = createHarness();
  openHarnesses.push(harness);
  return harness;
};

interface Drive {
  readonly drive: (harness: Harness) => void;
  /** Fixture families this scenario feeds through the pipeline. */
  readonly families: readonly FixtureFamily[];
  readonly name: string;
}

/** Every fixture family, driven to a representable snapshot. */
const DRIVES: readonly Drive[] = [
  {
    drive: (harness) => {
      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));
      harness.deliver(NEXT_URL, loadFixtureJson("next/initial-queue"));
    },
    families: ["next", "player"],
    name: "player/canonical + next/initial-queue",
  },
  {
    drive: (harness) => {
      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));
      harness.deliver(NEXT_URL, loadFixtureJson("next/initial-queue"));
      harness.deliver(PLAYER_URL, loadFixtureJson("player/framework-updates"));
      harness.emitVideo({
        at: 2000,
        currentTime: 0,
        duration: 185,
        freshStart: true,
        type: "play",
      });
    },
    families: ["next", "player"],
    name: "player/framework-updates + skip",
  },
  {
    drive: (harness) => {
      harness.deliver(NEXT_URL, loadFixtureJson("next/deep-nested"));
      harness.deliver(
        NEXT_CONTINUATION_URL,
        loadFixtureJson("next/continuation-append")
      );
    },
    families: ["next"],
    name: "next/deep-nested + next/continuation-append",
  },
  {
    drive: (harness) => {
      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));
      harness.deliver(PLAYER_URL, loadFixtureJson("player/prefetch-mismatch"));
      harness.request(HEARTBEAT_URL, loadFixtureJson("heartbeat/playing"));
    },
    families: ["heartbeat", "player"],
    name: "player/prefetch-mismatch + heartbeat/playing",
  },
  {
    drive: (harness) => {
      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-timed"));
    },
    families: ["browse"],
    name: "browse/lyrics-timed",
  },
  {
    drive: (harness) => {
      harness.deliver(
        GET_LYRICS_URL,
        loadFixtureJson("browse/lyrics-static-shelf")
      );
    },
    families: ["browse"],
    name: "get_lyrics/lyrics-static-shelf",
  },
  {
    drive: (harness) => {
      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-none"));
      harness.deliver(GET_TRANSCRIPT_URL, loadFixtureJson("browse/transcript"));
    },
    families: ["browse"],
    name: "browse/lyrics-none + browse/transcript",
  },
];

const describeIssues = (issues: readonly { path: PropertyKey[] }[]): string =>
  issues.map((issue) => `/${issue.path.join("/")}`).join(", ");

describe("contracts", () => {
  afterEach(() => {
    for (const harness of openHarnesses.splice(0)) {
      harness.stop();
    }
  });

  describe("state snapshot contract", () => {
    it("validates every scenario snapshot against the wire schema", () => {
      for (const { drive, name } of DRIVES) {
        const harness = open();
        drive(harness);
        const snapshot = toWireSnapshot(harness.state());
        const result = stateSnapshotSchema.safeParse(snapshot);

        expect(
          result.success,
          `${name}: ${result.success ? "" : describeIssues(result.error.issues)}`
        ).toBe(true);
      }
    });

    it("accepts core's track and static lyrics shapes unchanged", () => {
      const harness = open();
      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));
      harness.deliver(NEXT_URL, loadFixtureJson("next/initial-queue"));
      harness.deliver(
        GET_LYRICS_URL,
        loadFixtureJson("browse/lyrics-static-shelf")
      );

      const state = harness.state();
      // Core's lyrics already are the wire union, so no field needs adaptation.
      const result = stateSnapshotSchema.safeParse(state);

      expect(result.success, describeIssues(result.error?.issues ?? [])).toBe(
        true
      );

      const tracks = [state.track, ...state.queue].filter(
        (track) => track !== null
      );
      for (const track of tracks) {
        expect(trackSchema.safeParse(track).success).toBe(true);
      }
    });

    it("pins core's lyrics union validating verbatim on the wire schema", () => {
      const harness = open();
      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));
      harness.deliver(NEXT_URL, loadFixtureJson("next/initial-queue"));
      harness.deliver(BROWSE_URL, loadFixtureJson("browse/lyrics-timed"));

      const state = harness.state();

      // Fixture: browse/lyrics-timed — core state.lyrics is `{ kind, lines }`.
      expect(state.lyrics).toStrictEqual({
        kind: "timed",
        lines: [
          { startTimeMs: 0, text: "First line arrives last" },
          { startTimeMs: 4200, text: "Second line, offset form" },
          { startTimeMs: 9000, text: "Third line arrives first" },
        ],
      });

      // Timed lyrics are no longer a divergence: the core value validates as-is.
      const result = stateSnapshotSchema.safeParse(state);

      expect(result.success, describeIssues(result.error?.issues ?? [])).toBe(
        true
      );

      // The wire mapper is a pass-through, so it changes nothing about lyrics.
      expect(toWireLyrics(state.lyrics)).toStrictEqual(state.lyrics);
      expect(stateSnapshotSchema.safeParse(toWireSnapshot(state)).success).toBe(
        true
      );
    });
  });

  describe("video event contract", () => {
    const EVENTS: readonly VideoEventPayload[] = [
      { currentTime: 0, freshStart: true, type: "play" },
      { currentTime: 42.5, type: "play" },
      { currentTime: 43, paused: true, type: "pause" },
      { currentTime: 44, duration: 213, type: "timeupdate" },
      { currentTime: 45, type: "timeupdate" },
      { currentTime: 46, type: "seeked" },
      { duration: 213, type: "loadedmetadata" },
      { type: "loadedmetadata" },
      { duration: 213, type: "durationchange" },
      { volume: 0.42, type: "volumechange" },
      { volume: 1.4, type: "volumechange" },
      { currentTime: 213, type: "ended" },
    ];

    it("accepts the wire payloads produced for every core video event", () => {
      for (const event of EVENTS) {
        const payloads = toWireVideoEvents(event);

        expect(payloads.length, event.type).toBeGreaterThan(0);

        for (const payload of payloads) {
          const result = videoEventSchema.safeParse(payload);

          expect(
            result.success,
            `${event.type} -> ${JSON.stringify(payload)}: ${
              result.success ? "" : describeIssues(result.error.issues)
            }`
          ).toBe(true);
        }
      }
    });

    it("maps a fresh start to its own wire event", () => {
      expect(
        toWireVideoEvents({ currentTime: 0, freshStart: true, type: "play" })
      ).toStrictEqual([
        { currentTime: 0, type: "play" },
        { type: "freshStart" },
      ]);
      expect(toWireVideoEvents({ currentTime: 0, type: "play" })).toStrictEqual(
        [{ currentTime: 0, type: "play" }]
      );
    });

    it("clamps volume into the 0..1 wire range", () => {
      expect(
        toWireVideoEvents({ volume: 1.4, type: "volumechange" })
      ).toStrictEqual([{ type: "volumechange", volume: 1 }]);
      expect(
        toWireVideoEvents({ volume: -0.2, type: "volumechange" })
      ).toStrictEqual([{ type: "volumechange", volume: 0 }]);
    });

    it("folds the core-only event types onto their nearest wire member", () => {
      // `ended` has no wire member; it is reported as a pause.
      expect(
        toWireVideoEvents({ currentTime: 213, type: "ended" })
      ).toStrictEqual([{ currentTime: 213, type: "pause" }]);
      // `durationchange` has no wire member; it is reported as a metadata load.
      expect(
        toWireVideoEvents({ duration: 213, type: "durationchange" })
      ).toStrictEqual([{ duration: 213, type: "loadedmetadata" }]);

      // The wire union genuinely lacks those two members, which is why the mapper
      // exists instead of a direct cast.
      expect(
        videoEventSchema.safeParse({ currentTime: 1, type: "ended" }).success
      ).toBe(false);
      expect(
        videoEventSchema.safeParse({ duration: 1, type: "durationchange" })
          .success
      ).toBe(false);
    });

    it("keeps the resolver's internal timestamp off the wire", () => {
      // Core stamps `at` on its own events; the wire payload must not carry it.
      expect(
        videoEventSchema.safeParse({ at: 1, currentTime: 0, type: "play" })
          .success
      ).toBe(false);
      expect(
        videoEventSchema.safeParse(
          toWireVideoEvents({ currentTime: 0, type: "play" })[0]
        ).success
      ).toBe(true);
    });
  });

  describe("wire snapshot shape", () => {
    it("strips nothing the schema knows and adds nothing it rejects", () => {
      const harness = open();
      harness.deliver(PLAYER_URL, loadFixtureJson("player/canonical"));
      harness.deliver(NEXT_URL, loadFixtureJson("next/initial-queue"));
      harness.emitVideo({
        at: 1500,
        currentTime: 12.5,
        duration: 213,
        freshStart: true,
        type: "play",
      });
      harness.emitVideo({ at: 1600, volume: 0.65, type: "volumechange" });

      const snapshot = toWireSnapshot(harness.state());
      const parsed = stateSnapshotSchema.parse(snapshot);

      expect(parsed).toStrictEqual(snapshot);
      expect(parsed.playback).toStrictEqual({
        currentTime: 12.5,
        duration: 213,
        paused: false,
        volume: 0.65,
      });
      expect(parsed.videoHookHealth).toStrictEqual({
        hooked: true,
        lastEventAt: 1600,
      });
      expect(parsed.queue).toHaveLength(3);
      // The anchored track is the queue item, so it carries that one thumbnail.
      expect(parsed.track?.thumbnails).toHaveLength(1);
      expect(Object.isFrozen(parsed.track?.thumbnails)).toBe(false);
    });
  });

  describe("fixture coverage of the contract", () => {
    it("drives every fixture family through the wire contract", () => {
      const covered = new Set(DRIVES.flatMap((drive) => drive.families));

      expect([...covered].toSorted()).toStrictEqual([
        "browse",
        "heartbeat",
        "next",
        "player",
      ]);
      // The typed fixture view stays in use so its shapes cannot silently rot.
      expect(loadFixture("heartbeat/playing").sequenceNumber).toBe(4);
    });
  });
});
