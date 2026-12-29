/**
 * The volume loop: one module, one subscription, tested as a unit.
 *
 * The fake is a real `@lounge/core` store (it is the app's in-memory store and
 * costs nothing) with its writer wrapped so every level it was told is recorded.
 * A recorded `0.6` therefore means "the level 0.6 was applied", no matter who
 * applied it — which is exactly how the page's own `volumechange` arrives. The
 * page side is the `sent` port; a forwarded level is what the hook would apply.
 */
import { createLoungeStore } from "@lounge/core";
import type { LoungeStore, Track } from "@lounge/core";
import { describe, expect, it } from "vitest";

import {
  attachVolumeLoop,
  ECHO_WINDOW_MS,
  MAX_REASSERTS,
  REASSERT_WINDOW_MS,
  VOLUME_EPSILON,
} from "./volume-loop";

const track = (videoId: string, author = "Channel"): Track => ({
  author,
  lengthSeconds: 100,
  thumbnails: [],
  title: `Track ${videoId}`,
  videoId,
});

interface FakeStore {
  /** The injected clock the re-assert window reads. */
  readonly clock: { at: number };
  readonly store: LoungeStore;
  /** Every level the store was told, in order, whichever writer sent it. */
  readonly levels: number[];
  /** Every level the loop forwarded to the page. */
  readonly sent: number[];
  /** Every level the loop persisted. */
  readonly persisted: number[];
  /** The page's own `volumechange`: a restore or a manual move. */
  readonly reportVolume: (volume: number) => void;
  readonly startTrack: (videoId: string) => void;
}

const createFakeStore = (initialVolume = 1): FakeStore => {
  const store = createLoungeStore();
  const levels: number[] = [];
  const sent: number[] = [];
  const persisted: number[] = [];
  const clock = { at: 0 };

  store.update({
    playback: { ...store.get().playback, volume: initialVolume },
  });

  const { update } = store;
  store.update = (patch) => {
    if (patch.playback?.volume !== undefined) {
      levels.push(patch.playback.volume);
    }
    update(patch);
  };

  const reportVolume = (volume: number): void => {
    const { playback } = store.get();
    store.update({ playback: { ...playback, volume } });
  };

  const startTrack = (videoId: string): void => {
    store.update({ track: track(videoId) });
  };

  // The seeding write above is bookkeeping, not a decision under test.
  levels.length = 0;

  return { clock, levels, persisted, reportVolume, sent, startTrack, store };
};

const attach = (
  fake: FakeStore,
  storedVolume: number | undefined
): (() => void) =>
  attachVolumeLoop({
    now: () => fake.clock.at,
    persist: (level) => {
      fake.persisted.push(level);
    },
    sendToPage: (level) => {
      fake.sent.push(level);
    },
    stateStore: fake.store,
    storedVolume,
  });

/** Lets the pending restore arm (it waits one microtask for the burst to end). */
const settle = async (): Promise<void> => {};

describe(attachVolumeLoop, () => {
  it("applies the stored volume on a track start", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    expect(fake.levels).toStrictEqual([0.35]);

    stop();
  });

  it("restores the level of a track that was already playing", async () => {
    const fake = createFakeStore(0.9);
    fake.startTrack("one");

    const stop = attach(fake, 0.35);
    await settle();

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    expect(fake.levels).toStrictEqual([0.35]);

    stop();
  });

  it("re-asserts once when a late restore overwrites the write", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();
    // YouTube's restore, moments after the page had a track: it wins the store
    // for a moment and is then written back exactly once.
    fake.reportVolume(0.6);

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    expect(fake.levels).toStrictEqual([0.35, 0.6, 0.35]);

    stop();
  });

  it("gives up after the re-assert budget, then leaves a manual change alone", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();

    for (let index = 0; index < MAX_REASSERTS; index += 1) {
      fake.reportVolume(0.6);

      expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    }

    expect(fake.levels).toStrictEqual([0.35, 0.6, 0.35, 0.6, 0.35]);

    // Window closed: the user's own move stands.
    fake.reportVolume(0.1);

    expect(fake.store.get().playback.volume).toBeCloseTo(0.1, 5);
    expect(fake.levels.at(-1)).toBeCloseTo(0.1, 5);

    stop();
  });

  it("stops re-asserting once the track-start window has closed", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();

    // Long after player initialisation: a differing volume is a person acting.
    fake.clock.at = REASSERT_WINDOW_MS * 2;
    fake.reportVolume(0.6);

    expect(fake.store.get().playback.volume).toBeCloseTo(0.6, 5);
    expect(fake.levels).toStrictEqual([0.35, 0.6]);

    stop();
  });

  it("does not spend the budget on the echo of its own write", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();

    // The hook echoes the level back with last-bit noise, inside the dead band.
    fake.reportVolume(0.35 + VOLUME_EPSILON / 1000);
    fake.reportVolume(0.6);

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);

    stop();
  });

  it("yields to a writer that claimed the level in the same track start", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    // channel-defaults' per-channel default, synchronously, before the restore
    // has armed its re-assert.
    fake.reportVolume(0.2);
    await settle();

    // The more specific intent stands, and the late restore is not fought over.
    fake.reportVolume(0.6);

    expect(fake.store.get().playback.volume).toBeCloseTo(0.6, 5);
    expect(fake.levels).toStrictEqual([0.35, 0.2, 0.6]);

    stop();
  });

  it("keeps a user-set volume across a track change", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();
    // The user's own move, well outside the track-start window: it is the
    // newest intent and must survive the next track start.
    fake.clock.at = REASSERT_WINDOW_MS * 2;
    fake.reportVolume(0.5);
    await settle();

    expect(fake.store.get().playback.volume).toBeCloseTo(0.5, 5);

    fake.startTrack("two");
    await settle();

    // The pre-fix bug: the restore clobbered the user's level with its stale
    // startup snapshot on every track start.
    expect(fake.store.get().playback.volume).toBeCloseTo(0.5, 5);
    expect(fake.levels).toStrictEqual([0.35, 0.5]);

    stop();
  });

  it("fights a late restore with the user's latest level on the next track start", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();
    // The user's move, outside the track-start window: it becomes the wanted
    // level, not just the current one.
    fake.clock.at = REASSERT_WINDOW_MS * 2;
    fake.reportVolume(0.5);
    await settle();

    fake.startTrack("two");
    await settle();
    // YouTube restores its own value at this track start too; the user's
    // level is what gets re-asserted, not the startup snapshot.
    fake.reportVolume(0.9);

    expect(fake.store.get().playback.volume).toBeCloseTo(0.5, 5);
    // The first track start's restore (store volume 1 -> 0.35), the user's
    // move, YouTube's late restore at track two, and its re-assertion.
    expect(fake.levels).toStrictEqual([0.35, 0.5, 0.9, 0.5]);

    stop();
  });

  it("does nothing without a stored volume", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, undefined);

    fake.startTrack("one");
    await settle();
    fake.reportVolume(0.6);

    expect(fake.levels).toStrictEqual([0.6]);

    stop();
  });

  it("does nothing when the level already matches", async () => {
    const fake = createFakeStore(0.35);
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();

    expect(fake.levels).toStrictEqual([]);

    stop();
  });

  it("forwards every fresh write to the page and suppresses the echo", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();
    // Outside the track-start window, so the write below is not mistaken for
    // a late player restore and re-asserted over.
    fake.clock.at = REASSERT_WINDOW_MS * 2;

    // A plugin's write through the store: forwarded once...
    fake.reportVolume(0.7);

    expect(fake.sent).toStrictEqual([0.35, 0.7]);

    // ...and the page's echo of it — same level, inside the dead band — is
    // where the loop ends.
    fake.reportVolume(0.7);

    expect(fake.sent).toStrictEqual([0.35, 0.7]);

    stop();
  });

  it("persists every fresh write, never the echo of its own", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();
    fake.clock.at = REASSERT_WINDOW_MS * 2;
    fake.reportVolume(0.7);
    fake.reportVolume(0.7);

    expect(fake.persisted).toStrictEqual([0.35, 0.7]);

    stop();
  });

  it("does not adopt a write made inside a contested track start", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    // channel-defaults claims the track start synchronously...
    fake.reportVolume(0.2);
    await settle();
    // ...and its level must not become the restore target: the next track
    // start still restores the user's own preference.
    fake.reportVolume(0.4);
    await settle();

    fake.startTrack("two");
    await settle();

    expect(fake.store.get().playback.volume).toBeCloseTo(0.4, 5);

    stop();
  });

  it("stops writing and forwarding once detached", async () => {
    const fake = createFakeStore(0.9);
    const stop = attach(fake, 0.35);
    stop();

    // A track start with a level that differs from the stored one: attached,
    // this would have restored. Detached, nothing writes.
    fake.startTrack("one");
    await settle();

    expect(fake.levels).toStrictEqual([]);
    expect(fake.sent).toStrictEqual([]);
  });

  it("forwards the re-assert even when it matches an earlier forward", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();
    fake.reportVolume(0.6);

    // The restore is its own fresh write; the older 0.35 marker must not
    // swallow it as an echo.
    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    expect(fake.sent).toStrictEqual([0.35, 0.6, 0.35]);

    stop();
  });

  it("does not bounce a late echo of an earlier forward back to the page", async () => {
    const fake = createFakeStore();
    const stop = attach(fake, 0.35);

    fake.startTrack("one");
    await settle();
    fake.clock.at = REASSERT_WINDOW_MS * 2;

    // Two fresh writes cross (for example a page restore and a plugin write),
    // so both levels are in flight to the page.
    fake.reportVolume(0.4);
    fake.reportVolume(0.6);

    expect(fake.sent).toStrictEqual([0.35, 0.4, 0.6]);

    // Their echoes arrive out of order. Neither is a new user intent, so
    // neither is forwarded back — the loop settles at the last write.
    fake.reportVolume(0.4);
    fake.reportVolume(0.6);

    expect(fake.sent).toStrictEqual([0.35, 0.4, 0.6]);
    expect(fake.persisted).toStrictEqual([0.35, 0.4, 0.6]);
    expect(fake.store.get().playback.volume).toBeCloseTo(0.6, 5);

    stop();
  });

  it("treats an old level as fresh once the echo window has passed", () => {
    const fake = createFakeStore();
    const stop = attach(fake, undefined);

    fake.reportVolume(0.4);
    fake.reportVolume(0.6);

    expect(fake.sent).toStrictEqual([0.4, 0.6]);

    fake.clock.at = ECHO_WINDOW_MS + 1;
    fake.reportVolume(0.4);

    expect(fake.sent).toStrictEqual([0.4, 0.6, 0.4]);

    stop();
  });
});
