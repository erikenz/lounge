/**
 * Volume restore: the pure logic, and its store adapter, against a fake store.
 *
 * The fake is a real `@lounge/core` store (it is the app's in-memory store and
 * costs nothing) with its writer wrapped so every level it was told is recorded.
 * A recorded `0.6` therefore means "the level 0.6 was applied", no matter who
 * applied it — which is exactly how the page's own `volumechange` arrives.
 */
import { createLoungeStore } from "@lounge/core";
import type { LoungeStore, Track } from "@lounge/core";
import { describe, expect, it } from "vitest";

import {
  attachVolumeRestore,
  MAX_REASSERTS,
  VOLUME_EPSILON,
} from "./volume-restore";

const track = (videoId: string, author = "Channel"): Track => ({
  author,
  lengthSeconds: 100,
  thumbnails: [],
  title: `Track ${videoId}`,
  videoId,
});

interface FakeStore {
  readonly store: LoungeStore;
  /** Every level the store was told, in order, whichever writer sent it. */
  readonly levels: number[];
  /** The page's own `volumechange`: a restore or a manual move. */
  readonly reportVolume: (volume: number) => void;
  readonly startTrack: (videoId: string) => void;
}

const createFakeStore = (initialVolume = 1): FakeStore => {
  const store = createLoungeStore();
  const levels: number[] = [];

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

  return { levels, reportVolume, startTrack, store };
};

/** Lets the pending restore arm (it waits one microtask for the burst to end). */
const settle = (): Promise<void> => Promise.resolve();

describe("attachVolumeRestore", () => {
  it("applies the stored volume on a track start", async () => {
    const fake = createFakeStore();
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });

    fake.startTrack("one");
    await settle();

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    expect(fake.levels).toEqual([0.35]);
    stop();
  });

  it("restores the level of a track that was already playing", async () => {
    const fake = createFakeStore(0.9);
    fake.startTrack("one");

    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });
    await settle();

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    expect(fake.levels).toEqual([0.35]);
    stop();
  });

  it("re-asserts once when a late restore overwrites the write", async () => {
    const fake = createFakeStore();
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });

    fake.startTrack("one");
    await settle();
    // YouTube's restore, seconds after the page had a track: it wins the store
    // for a moment and is then written back exactly once.
    fake.reportVolume(0.6);

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    expect(fake.levels).toEqual([0.35, 0.6, 0.35]);
    stop();
  });

  it("gives up after the re-assert budget, then leaves a manual change alone", async () => {
    const fake = createFakeStore();
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });

    fake.startTrack("one");
    await settle();

    for (let index = 0; index < MAX_REASSERTS; index += 1) {
      fake.reportVolume(0.6);
      expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    }
    expect(fake.levels).toEqual([0.35, 0.6, 0.35, 0.6, 0.35]);

    // Window closed: the user's own move stands.
    fake.reportVolume(0.1);
    expect(fake.store.get().playback.volume).toBeCloseTo(0.1, 5);
    expect(fake.levels.at(-1)).toBeCloseTo(0.1, 5);
    stop();
  });

  it("does not spend the budget on the echo of its own write", async () => {
    const fake = createFakeStore();
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });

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
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });

    fake.startTrack("one");
    // channel-defaults' per-channel default, synchronously, before the restore
    // has armed its re-assert.
    fake.reportVolume(0.2);
    await settle();

    // The more specific intent stands, and the late restore is not fought over.
    fake.reportVolume(0.6);
    expect(fake.store.get().playback.volume).toBeCloseTo(0.6, 5);
    expect(fake.levels).toEqual([0.35, 0.2, 0.6]);
    stop();
  });

  it("restores again on the next track start", async () => {
    const fake = createFakeStore();
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });

    fake.startTrack("one");
    await settle();
    fake.reportVolume(0.1);
    fake.reportVolume(0.1);
    fake.reportVolume(0.1);
    expect(fake.store.get().playback.volume).toBeCloseTo(0.1, 5);

    fake.startTrack("two");
    await settle();

    expect(fake.store.get().playback.volume).toBeCloseTo(0.35, 5);
    stop();
  });

  it("does nothing without a stored volume", async () => {
    const fake = createFakeStore();
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: undefined,
    });

    fake.startTrack("one");
    await settle();
    fake.reportVolume(0.6);

    expect(fake.levels).toEqual([0.6]);
    stop();
  });

  it("does nothing when the level already matches", async () => {
    const fake = createFakeStore(0.35);
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });

    fake.startTrack("one");
    await settle();

    expect(fake.levels).toEqual([]);
    stop();
  });

  it("stops writing once detached", async () => {
    const fake = createFakeStore();
    const stop = attachVolumeRestore({
      stateStore: fake.store,
      storedVolume: 0.35,
    });
    stop();

    fake.startTrack("one");
    await settle();

    expect(fake.levels).toEqual([]);
  });
});
