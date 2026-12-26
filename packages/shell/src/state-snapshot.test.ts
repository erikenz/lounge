/**
 * Boundary tests for the snapshot adapter.
 *
 * `toStateSnapshot` is the only thing between raw YouTube values (`NaN` media
 * durations, protocol-relative artwork URLs, fractional image sizes) and the
 * strict wire schema in `@lounge/ipc`. Every row below pins one edge rule the
 * module header promises and then validates the adapted result against the real
 * `stateSnapshotSchema`, so a schema and adapter that drift apart fail here
 * instead of logging a runtime warn on every snapshot push.
 *
 * The rows marked `adapterRequired` additionally prove the raw core state is
 * *invalid* on the wire: that is what makes the normalisation load-bearing
 * rather than decorative.
 */

import type { LoungeState, Lyrics, Track } from "@lounge/core";
import type { StateSnapshot } from "@lounge/ipc";
import { stateSnapshotSchema } from "@lounge/ipc";
import { describe, expect, it } from "vitest";

import { toAbsoluteUrl, toStateSnapshot } from "./state-snapshot";

/** A core track that is already valid on the wire: rows override one field. */
const track = (overrides: Partial<Track> = {}): Track => ({
  author: "Some Channel",
  lengthSeconds: 231,
  thumbnails: [
    {
      height: 202,
      url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
      width: 360,
    },
  ],
  title: "A Song",
  videoId: "abc123",
  ...overrides,
});

/** Playback state with valid defaults: rows patch only the suspect value. */
const playback = (
  patch: Partial<LoungeState["playback"]> = {}
): LoungeState["playback"] => ({
  currentTime: 0,
  duration: 0,
  paused: false,
  volume: 1,
  ...patch,
});

/** A complete core state: rows patch only the field under test. */
const coreState = (overrides: Partial<LoungeState> = {}): LoungeState => ({
  lyrics: null,
  playability: null,
  playback: playback(),
  queue: [],
  track: track(),
  videoHookHealth: { hooked: false, lastEventAt: null },
  ...overrides,
});

const thumbnail = (overrides: Partial<Track["thumbnails"][number]> = {}) => ({
  height: 202,
  url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
  width: 360,
  ...overrides,
});

/**
 * Built from parts on purpose: a literal script URL in a source file is a lint
 * finding of its own (`no-script-url`), and this one is test data the adapter
 * has to refuse, never something to execute.
 */
const SCRIPT_URL = ["javascript", ":alert(1)"].join("");

/** A first mismatching path is what a rejected snapshot logs in production. */
const describeIssues = (issues: readonly { path: PropertyKey[] }[]): string =>
  issues.map((issue) => `/${issue.path.join("/")}`).join(", ");

interface EdgeRow {
  /**
   * `true` when the raw core value does not validate on the wire, which is the
   * reason the adapter exists for this row. `false` marks a healthy value the
   * adapter must leave alone.
   */
  readonly adapterRequired: boolean;
  readonly check: (snapshot: StateSnapshot) => void;
  readonly name: string;
  readonly state: LoungeState;
}

const EDGE_ROWS: readonly EdgeRow[] = [
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.playback.duration).toBe(0);
      expect(snapshot.playback.currentTime).toBe(0);
      expect(snapshot.track?.lengthSeconds).toBe(0);
    },
    name: "maps a NaN media duration to zero (a live stream reports NaN)",
    state: coreState({
      playback: playback({ currentTime: Number.NaN, duration: Number.NaN }),
      track: track({ lengthSeconds: Number.NaN }),
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.playback.duration).toBe(0);
    },
    name: "maps an infinite duration to zero",
    state: coreState({
      playback: playback({ duration: Number.POSITIVE_INFINITY }),
    }),
  },
  {
    adapterRequired: false,
    check: (snapshot) => {
      expect(snapshot.playback.duration).toBe(254.5);
      expect(snapshot.playback.currentTime).toBe(12.25);
    },
    name: "keeps a finite fractional duration as reported, never rounding it",
    state: coreState({
      playback: playback({ currentTime: 12.25, duration: 254.5 }),
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.playback.currentTime).toBe(0);
      expect(snapshot.playback.volume).toBe(0);
    },
    name: "clamps a negative position and volume to zero",
    state: coreState({
      playback: playback({ currentTime: -3, volume: -0.2 }),
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.playback.volume).toBe(1);
    },
    name: "clamps a volume above the element's range to one",
    state: coreState({ playback: playback({ volume: 1.4 }) }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.playback.volume).toBe(0);
    },
    name: "maps a NaN volume to zero",
    state: coreState({ playback: playback({ volume: Number.NaN }) }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.track?.thumbnails[0].url).toBe(
        "https://i.ytimg.com/vi/abc123/hqdefault.jpg"
      );
    },
    name: "upgrades a protocol-relative thumbnail URL to https",
    state: coreState({
      track: track({
        thumbnails: [
          thumbnail({ url: "//i.ytimg.com/vi/abc123/hqdefault.jpg" }),
        ],
      }),
    }),
  },
  {
    adapterRequired: false,
    check: (snapshot) => {
      expect(
        snapshot.track?.thumbnails.map((entry) => entry.url)
      ).toStrictEqual([
        "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
        "http://i.ytimg.com/vi/abc123/hqdefault.jpg",
      ]);
    },
    name: "keeps absolute http(s) thumbnail URLs exactly as reported",
    state: coreState({
      track: track({
        thumbnails: [
          thumbnail(),
          thumbnail({ url: "http://i.ytimg.com/vi/abc123/hqdefault.jpg" }),
        ],
      }),
    }),
  },
  {
    // `z.url()` accepts `data:` and script URLs alike, so the schema alone
    // would let those through: the scheme filter is what keeps them out, and the
    // relative/empty entries are the ones the schema itself already refuses.
    adapterRequired: true,
    check: (snapshot) => {
      expect(
        snapshot.track?.thumbnails.map((entry) => entry.url)
      ).toStrictEqual(["https://i.ytimg.com/vi/abc123/hqdefault.jpg"]);
    },
    name: "drops thumbnails whose URL cannot load outside the page",
    state: coreState({
      track: track({
        thumbnails: [
          thumbnail(),
          thumbnail({ url: SCRIPT_URL }),
          thumbnail({ url: "data:image/png;base64,AAAA" }),
          thumbnail({ url: "/relative/path.jpg" }),
          thumbnail({ url: "" }),
        ],
      }),
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.track?.thumbnails[0]).toStrictEqual({
        height: 202,
        url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
        width: 361,
      });
    },
    name: "rounds non-integer thumbnail dimensions to whole pixels",
    state: coreState({
      track: track({
        thumbnails: [thumbnail({ height: 202.4, width: 360.5 })],
      }),
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.track?.thumbnails[0].height).toBe(0);
      expect(snapshot.track?.thumbnails[0].width).toBe(0);
    },
    name: "maps an unusable thumbnail dimension to zero",
    state: coreState({
      track: track({
        thumbnails: [thumbnail({ height: Number.NaN, width: -12 })],
      }),
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.track).toBeNull();
      expect(snapshot.queue.map((entry) => entry.videoId)).toStrictEqual([
        "abc123",
      ]);
    },
    name: "drops a track with an empty video id instead of publishing it",
    state: coreState({
      queue: [track({ videoId: "" }), track()],
      track: track({ videoId: "" }),
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.queue.map((entry) => entry.videoId)).toStrictEqual([
        "abc123",
        "def456",
      ]);
    },
    name: "keeps queue order while dropping only the unpublishable tracks",
    state: coreState({
      queue: [track(), track({ videoId: "" }), track({ videoId: "def456" })],
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.videoHookHealth).toStrictEqual({
        hooked: true,
        lastEventAt: 1_700_000_000_001,
      });
    },
    name: "rounds a fractional health timestamp to whole milliseconds",
    state: coreState({
      videoHookHealth: { hooked: true, lastEventAt: 1_700_000_000_000.6 },
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.videoHookHealth).toStrictEqual({
        hooked: false,
        lastEventAt: null,
      });
    },
    name: "maps a NaN health timestamp to null",
    state: coreState({
      videoHookHealth: { hooked: false, lastEventAt: Number.NaN },
    }),
  },
  {
    adapterRequired: true,
    check: (snapshot) => {
      expect(snapshot.videoHookHealth.lastEventAt).toBeNull();
    },
    name: "maps a pre-epoch health timestamp to null",
    state: coreState({
      videoHookHealth: { hooked: true, lastEventAt: -1 },
    }),
  },
  {
    adapterRequired: false,
    check: (snapshot) => {
      expect(snapshot.videoHookHealth).toStrictEqual({
        hooked: true,
        lastEventAt: null,
      });
    },
    name: "keeps a hooked hook with no event yet as a null timestamp",
    state: coreState({
      videoHookHealth: { hooked: true, lastEventAt: null },
    }),
  },
  {
    adapterRequired: false,
    check: (snapshot) => {
      expect(snapshot.playability).toStrictEqual({
        reason: "This video is not available",
        status: "UNPLAYABLE",
      });
    },
    name: "carries playability through unchanged",
    state: coreState({
      playability: {
        reason: "This video is not available",
        status: "UNPLAYABLE",
      },
    }),
  },
];

describe("toStateSnapshot wire edge rules", () => {
  it.each(EDGE_ROWS)("$name", ({ adapterRequired, check, state }) => {
    const snapshot = toStateSnapshot(state);
    const parsed = stateSnapshotSchema.safeParse(snapshot);

    expect(parsed.success, describeIssues(parsed.error?.issues ?? [])).toBe(
      true
    );
    // The other half of the contract: a healthy row must not be rewritten, and a
    // hostile row must genuinely have needed the adapter.
    expect(stateSnapshotSchema.safeParse(state).success).toBe(!adapterRequired);

    check(snapshot);
  });
});

describe("toStateSnapshot pass-through shapes", () => {
  it("copies timed lyrics into a mutable array", () => {
    const lyrics: Lyrics = {
      kind: "timed",
      lines: [
        { startTimeMs: 0, text: "First" },
        { startTimeMs: 4200, text: "Second" },
      ],
    };

    const snapshot = toStateSnapshot(coreState({ lyrics }));

    expect(snapshot.lyrics).toStrictEqual({
      kind: "timed",
      lines: [
        { startTimeMs: 0, text: "First" },
        { startTimeMs: 4200, text: "Second" },
      ],
    });

    // The wire type is a mutable array while core's is `readonly`: the adapter
    // copies rather than leaking core's array across the process boundary.
    const lines =
      snapshot.lyrics?.kind === "timed" ? snapshot.lyrics.lines : [];

    expect(lines).not.toBe(lyrics.lines);
  });

  it("rounds fractional timed-lyric milliseconds to the wire integer", () => {
    // The wire schema demands z.int(); core could hand back a fractional ms
    // without the adapter silently becoming a boundary that rejects valid state.
    const lyrics: Lyrics = {
      kind: "timed",
      lines: [{ startTimeMs: 4200.6, text: "First" }],
    };

    const snapshot = toStateSnapshot(coreState({ lyrics }));

    expect(snapshot.lyrics).toStrictEqual({
      kind: "timed",
      lines: [{ startTimeMs: 4201, text: "First" }],
    });
  });

  it("passes static lyrics through verbatim", () => {
    const snapshot = toStateSnapshot(
      coreState({ lyrics: { kind: "static", text: "One block of text" } })
    );

    expect(snapshot.lyrics).toStrictEqual({
      kind: "static",
      text: "One block of text",
    });
  });

  it("keeps null lyrics and null playability as null", () => {
    const snapshot = toStateSnapshot(
      coreState({ lyrics: null, playability: null })
    );

    expect(snapshot.lyrics).toBeNull();
    expect(snapshot.playability).toBeNull();
  });

  it("adapts a fully populated state to exactly the wire shape", () => {
    const snapshot = toStateSnapshot(
      coreState({
        lyrics: {
          kind: "timed",
          lines: [{ startTimeMs: 0, text: "First" }],
        },
        playability: { reason: null, status: "OK" },
        playback: {
          currentTime: 12.5,
          duration: 231,
          paused: false,
          volume: 0.4,
        },
        queue: [track({ videoId: "def456" })],
        videoHookHealth: { hooked: true, lastEventAt: 1_700_000_000_000 },
      })
    );

    // One exhaustive assertion: a renamed or dropped wire field breaks this even
    // when the value itself happens to stay schema-valid.
    expect(snapshot).toStrictEqual({
      lyrics: {
        kind: "timed",
        lines: [{ startTimeMs: 0, text: "First" }],
      },
      playability: { reason: null, status: "OK" },
      playback: {
        currentTime: 12.5,
        duration: 231,
        paused: false,
        volume: 0.4,
      },
      queue: [
        {
          author: "Some Channel",
          lengthSeconds: 231,
          thumbnails: [
            {
              height: 202,
              url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
              width: 360,
            },
          ],
          title: "A Song",
          videoId: "def456",
        },
      ],
      track: {
        author: "Some Channel",
        lengthSeconds: 231,
        thumbnails: [
          {
            height: 202,
            url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
            width: 360,
          },
        ],
        title: "A Song",
        videoId: "abc123",
      },
      videoHookHealth: { hooked: true, lastEventAt: 1_700_000_000_000 },
    });
  });
});

describe(toAbsoluteUrl, () => {
  it("answers the shared 'will this URL load' question for both adapters", () => {
    expect(toAbsoluteUrl("//i.ytimg.com/vi/abc123/hq.jpg")).toBe(
      "https://i.ytimg.com/vi/abc123/hq.jpg"
    );
    expect(toAbsoluteUrl("https://i.ytimg.com/vi/abc123/hq.jpg")).toBe(
      "https://i.ytimg.com/vi/abc123/hq.jpg"
    );
    expect(toAbsoluteUrl("http://i.ytimg.com/vi/abc123/hq.jpg")).toBe(
      "http://i.ytimg.com/vi/abc123/hq.jpg"
    );
    // Everything the app is not allowed to hand to the OS or the wire.
    expect(toAbsoluteUrl("file:///etc/passwd")).toBeNull();
    expect(toAbsoluteUrl(SCRIPT_URL)).toBeNull();
    expect(toAbsoluteUrl("/vi/abc123/hq.jpg")).toBeNull();
    expect(toAbsoluteUrl("")).toBeNull();
  });
});
