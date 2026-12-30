/**
 * The `state-snapshot` subscription tracker: registration, priming, cleanup and
 * the trust rule, against fake sender `webContents`.
 *
 * The push side lives in `push-service.test.ts`; the targeting rule itself in
 * `snapshot-targets.test.ts`. What is covered here is the record lifecycle the
 * preload bridge's `subscription-command` reports drive: a subscribe primes,
 * an unsubscribe or a destroyed sender stops delivery, a main-frame navigation
 * or reload drops the record, and an untrusted document is refused outright —
 * a subscription can only narrow delivery among already-trusted windows.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import type { WatchSubscriptionCommand } from "../../shared/channels";
import { createSnapshotSubscriptions } from "./snapshot-subscriptions";
import type { SubscriptionSenderLike } from "./snapshot-subscriptions";

interface FakeSender {
  readonly sender: SubscriptionSenderLike;
  /** Marks the renderer gone, the way a closed window or crash does. */
  readonly destroy: () => void;
  /** Delivers a `webContents` event the way Electron would. */
  readonly emit: (channel: string, ...args: unknown[]) => void;
  /** Moves the document, the way a navigation does. */
  readonly navigate: (url: string) => void;
  /** How many listeners one channel carries, for watcher-disposal asserts. */
  readonly listenerCount: (channel: string) => number;
}

const RENDERER_ROOT = path.resolve("/app/out/renderer");
const fileUrl = (target: string): string =>
  pathToFileURL(path.resolve(target)).href;
const MUSIC = "https://www.youtube.com/";
const DEBUG_PAGE = fileUrl("/app/out/renderer/debug/index.html");
const PANEL = "data:text/html;charset=utf-8,%3Cp%3Epanel%3C%2Fp%3E";
const FOREIGN = "https://example.com/";
const FOREIGN_FILE = fileUrl("/etc/passwd");
const ESCAPED_FILE = fileUrl("/app/out/renderer/../../etc/passwd");
const PDF = "data:application/pdf;base64,JVBERi0=";

const createSender = (url = DEBUG_PAGE): FakeSender => {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  let currentUrl = url;
  let gone = false;
  const sender: SubscriptionSenderLike = {
    isDestroyed: () => gone,
    getURL: () => currentUrl,
    on: (channel, listener) => {
      const existing = listeners.get(channel) ?? [];
      listeners.set(channel, [...existing, listener]);
    },
    removeListener: (channel, listener) => {
      const existing = listeners.get(channel) ?? [];
      const next = existing.filter((one) => one !== listener);
      if (next.length === 0) {
        listeners.delete(channel);
      } else {
        listeners.set(channel, next);
      }
    },
  };
  const emit = (channel: string, ...args: unknown[]): void => {
    for (const listener of listeners.get(channel) ?? []) {
      listener(...args);
    }
  };

  return {
    destroy: () => {
      gone = true;
      // Electron emits `destroyed` on the webContents itself.
      emit("destroyed");
    },
    emit,
    navigate: (next) => {
      currentUrl = next;
    },
    listenerCount: (channel) => (listeners.get(channel) ?? []).length,
    sender,
  };
};

interface TrackerHarness {
  readonly primed: unknown[];
  readonly tracker: ReturnType<typeof createSnapshotSubscriptions>;
}

const createHarness = (): TrackerHarness => {
  const primed: unknown[] = [];
  return {
    primed,
    tracker: createSnapshotSubscriptions({
      prime: (sender) => {
        primed.push(sender);
      },
      rendererRoot: RENDERER_ROOT,
    }),
  };
};

const command = (
  action: "subscribe" | "unsubscribe",
  channel: WatchSubscriptionCommand["channel"] = "state-snapshot"
): WatchSubscriptionCommand => ({ action, channel });

describe(createSnapshotSubscriptions, () => {
  it("answers subscribed for nothing before any record exists", () => {
    const { tracker } = createHarness();
    const sender = createSender();

    expect(tracker.subscribed(sender.sender)).toBe(false);
  });

  it("records a subscription and primes the sender immediately", () => {
    const { primed, tracker } = createHarness();
    const sender = createSender();

    tracker.apply(command("subscribe"), { sender: sender.sender });

    expect(tracker.subscribed(sender.sender)).toBe(true);
    expect(primed).toStrictEqual([sender.sender]);
  });

  it("accepts records from every document a snapshot could already reach", () => {
    const { primed, tracker } = createHarness();

    for (const url of [MUSIC, DEBUG_PAGE, PANEL]) {
      const sender = createSender(url);

      tracker.apply(command("subscribe"), { sender: sender.sender });

      expect(tracker.subscribed(sender.sender)).toBe(true);
    }

    expect(primed).toHaveLength(3);
  });

  it("stops delivering after the unsubscribe the bridge returned", () => {
    const { primed, tracker } = createHarness();
    const sender = createSender();

    tracker.apply(command("subscribe"), { sender: sender.sender });
    tracker.apply(command("unsubscribe"), { sender: sender.sender });

    expect(tracker.subscribed(sender.sender)).toBe(false);
    expect(primed).toHaveLength(1);
  });

  it("keeps the record while one of several listeners is still attached", () => {
    const { primed, tracker } = createHarness();
    const sender = createSender();

    tracker.apply(command("subscribe"), { sender: sender.sender });
    tracker.apply(command("subscribe"), { sender: sender.sender });
    tracker.apply(command("unsubscribe"), { sender: sender.sender });

    expect(tracker.subscribed(sender.sender)).toBe(true);
    // Priming belongs to the first registration only.
    expect(primed).toHaveLength(1);

    tracker.apply(command("unsubscribe"), { sender: sender.sender });

    expect(tracker.subscribed(sender.sender)).toBe(false);
  });

  it("drops the record when the sender is destroyed", () => {
    const { tracker } = createHarness();
    const sender = createSender();

    tracker.apply(command("subscribe"), { sender: sender.sender });

    expect(tracker.subscribed(sender.sender)).toBe(true);

    sender.destroy();

    expect(tracker.subscribed(sender.sender)).toBe(false);
  });

  it("drops the record when the document navigates or reloads", () => {
    const { tracker } = createHarness();
    const sender = createSender();

    tracker.apply(command("subscribe"), { sender: sender.sender });

    // A reload is a main-frame navigation: the fresh document re-subscribes.
    sender.emit("did-start-navigation", {}, DEBUG_PAGE, false, true);

    expect(tracker.subscribed(sender.sender)).toBe(false);

    tracker.apply(command("subscribe"), { sender: sender.sender });
    // In-place (SPA route) navigation keeps the document, so the record stays.
    sender.emit("did-start-navigation", {}, DEBUG_PAGE, true, true);

    expect(tracker.subscribed(sender.sender)).toBe(true);
  });

  it("ignores records for channels whose delivery is not narrowed", () => {
    const { primed, tracker } = createHarness();
    const sender = createSender();

    tracker.apply(command("subscribe", "playback-command"), {
      sender: sender.sender,
    });
    tracker.apply(command("subscribe", "plugin-state"), {
      sender: sender.sender,
    });

    expect(tracker.subscribed(sender.sender)).toBe(false);
    expect(primed).toStrictEqual([]);
  });

  it("refuses a subscription from a document no snapshot could reach", () => {
    const { primed, tracker } = createHarness();

    for (const url of [
      FOREIGN,
      "https://www.youtube.com.evil.test/",
      FOREIGN_FILE,
      ESCAPED_FILE,
      PDF,
    ]) {
      const sender = createSender(url);

      tracker.apply(command("subscribe"), { sender: sender.sender });

      expect(tracker.subscribed(sender.sender)).toBe(false);
      expect(primed).toStrictEqual([]);
    }
  });

  it("refuses a subscription whose sender cannot be identified", () => {
    const { primed, tracker } = createHarness();
    const sender = createSender();

    for (const event of [{}, { sender: null }, { sender: "wc" }]) {
      tracker.apply(command("subscribe"), event);
    }

    expect(tracker.subscribed(sender.sender)).toBe(false);
    expect(primed).toStrictEqual([]);
  });

  it("refuses a subscription from a sender that died mid-report", () => {
    const { primed, tracker } = createHarness();
    const sender = createSender();

    sender.destroy();
    tracker.apply(command("subscribe"), { sender: sender.sender });

    expect(tracker.subscribed(sender.sender)).toBe(false);
    expect(primed).toStrictEqual([]);
  });

  it("does not stack stale watchers across record cycles", () => {
    const { tracker } = createHarness();
    const sender = createSender();

    // Subscribe/unsubscribe cycles must dispose the watcher pair each time.
    for (let cycle = 0; cycle < 3; cycle += 1) {
      tracker.apply(command("subscribe"), { sender: sender.sender });
      tracker.apply(command("unsubscribe"), { sender: sender.sender });
    }

    expect(sender.listenerCount("did-start-navigation")).toBe(0);
    expect(sender.listenerCount("destroyed")).toBe(0);

    // The same holds when a navigation drops the record instead.
    tracker.apply(command("subscribe"), { sender: sender.sender });
    sender.emit("did-start-navigation", {}, DEBUG_PAGE, false, true);

    expect(sender.listenerCount("did-start-navigation")).toBe(0);
    expect(sender.listenerCount("destroyed")).toBe(0);

    // A live record still carries exactly one watcher pair.
    tracker.apply(command("subscribe"), { sender: sender.sender });

    expect(sender.listenerCount("did-start-navigation")).toBe(1);
    expect(sender.listenerCount("destroyed")).toBe(1);
    expect(tracker.subscribed(sender.sender)).toBe(true);
  });

  it("primes again when a reloaded document re-subscribes", () => {
    const { primed, tracker } = createHarness();
    const sender = createSender();

    tracker.apply(command("subscribe"), { sender: sender.sender });
    sender.emit("did-start-navigation", {}, DEBUG_PAGE, false, true);
    tracker.apply(command("subscribe"), { sender: sender.sender });

    expect(primed).toHaveLength(2);
    expect(tracker.subscribed(sender.sender)).toBe(true);
  });
});
