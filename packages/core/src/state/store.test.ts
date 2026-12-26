import { describe, expect, it, vi } from "vitest";

import type { LoungeState } from "../types";
import { createInitialState, createLoungeStore } from "./store";

describe("lounge store", () => {
  it("starts with a complete idle snapshot", () => {
    expect(createInitialState()).toStrictEqual({
      track: null,
      playability: null,
      playback: { paused: true, currentTime: 0, duration: 0, volume: 1 },
      queue: [],
      lyrics: null,
      videoHookHealth: { hooked: false, lastEventAt: null },
    });
    expect(createLoungeStore().get()).toStrictEqual(createInitialState());
  });

  it("returns immutable replacement snapshots", () => {
    const store = createLoungeStore();
    const before = store.get();
    const queue = [
      {
        videoId: "a",
        title: "A",
        author: "X",
        lengthSeconds: 1,
        thumbnails: [],
      },
    ];

    store.update({ queue });

    expect(store.get()).not.toBe(before);
    expect(before.queue).toStrictEqual([]);
    expect(store.get().queue).toBe(queue);
  });

  it("notifies subscribers with the new snapshot", () => {
    const store = createLoungeStore();
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    store.subscribe(listener);

    store.update({
      playback: { paused: false, currentTime: 3, duration: 10, volume: 1 },
    });

    expect(listener).toHaveBeenCalledOnce();
    expect(listener.mock.calls[0]?.[0]).toBe(store.get());
    expect(store.get().playback.paused).toBe(false);
  });

  it("does not notify when a patch changes nothing", () => {
    const store = createLoungeStore();
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    store.subscribe(listener);

    store.update({ track: null });
    store.update({
      playback: { paused: true, currentTime: 0, duration: 0, volume: 1 },
    });

    expect(listener).not.toHaveBeenCalled();
  });

  it("compares nested objects field by field", () => {
    const store = createLoungeStore();
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    store.subscribe(listener);
    const playback = { paused: true, currentTime: 0, duration: 0, volume: 1 };

    store.update({ playback });

    expect(listener).not.toHaveBeenCalled();

    store.update({ playback: { ...playback, volume: 0.5 } });

    expect(listener).toHaveBeenCalledOnce();
    expect(store.get().playback.volume).toBe(0.5);

    store.update({ playback: { ...playback, volume: 0.5 } });

    expect(listener).toHaveBeenCalledOnce();
  });

  it("stops notifying after unsubscribe and tolerates double unsubscribe", () => {
    const store = createLoungeStore();
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    unsubscribe();

    store.update({ lyrics: null });

    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies every subscriber and keeps them independent", () => {
    const store = createLoungeStore();
    const first = vi.fn<(...args: unknown[]) => unknown>();
    const second = vi.fn<(...args: unknown[]) => unknown>();
    store.subscribe(first);
    const unsubscribeSecond = store.subscribe(second);

    store.update({ playability: { status: "OK", reason: null } });
    unsubscribeSecond();
    store.update({ playability: { status: "UNPLAYABLE", reason: "nope" } });

    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledOnce();
    expect(store.get().playability).toStrictEqual({
      status: "UNPLAYABLE",
      reason: "nope",
    });
  });

  it("delivers the triggering snapshot before a reentrant sibling update", () => {
    const store = createLoungeStore();
    const observed = vi.fn<(state: LoungeState) => void>();
    const late = vi.fn<(state: LoungeState) => void>();
    const triggering = { status: "OK", reason: null } as const;
    const reentrant = { status: "UNPLAYABLE", reason: "nope" } as const;
    let triggered = false;

    store.subscribe(observed);
    store.subscribe((state) => {
      if (triggered || state.playability?.status !== "OK") {
        return;
      }
      triggered = true;
      store.update({ playability: reentrant });
    });
    store.subscribe(late);

    store.update({ playability: triggering });

    expect(
      observed.mock.calls.map(([state]) => state.playability)
    ).toStrictEqual([triggering, reentrant]);
    expect(late.mock.calls.map(([state]) => state.playability)).toStrictEqual([
      reentrant,
      triggering,
    ]);
  });

  it("survives a subscriber that unsubscribes during notification", () => {
    const store = createLoungeStore();
    const second = vi.fn<(...args: unknown[]) => unknown>();
    const unsubscribeFirst = store.subscribe(() => {
      unsubscribeFirst();
    });

    store.subscribe(second);
    store.update({ playability: { status: "OK", reason: null } });

    expect(second).toHaveBeenCalledOnce();
  });

  it("continues notifying when a listener throws", () => {
    const store = createLoungeStore();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const later = vi.fn<(state: LoungeState) => void>();
    const bomb = new Error("listener bomb");
    store.subscribe(() => {
      throw bomb;
    });
    store.subscribe(later);

    expect(() => {
      store.update({ playability: { status: "OK", reason: null } });
    }).not.toThrow();

    expect(later).toHaveBeenCalledOnce();

    // The snapshot is committed before anyone is called, so the throw changes
    // nothing about what the surviving listener sees.
    const [snapshot] = later.mock.calls[0] ?? [];

    expect(snapshot?.playability).toStrictEqual({
      reason: null,
      status: "OK",
    });
    expect(errorSpy).toHaveBeenCalledWith("[core] state listener failed", {
      error: bomb,
    });

    errorSpy.mockRestore();
  });
});
