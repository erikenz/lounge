/**
 * Per-window `state-snapshot` subscriptions, recorded between the preload
 * bridge and main.
 *
 * The preload bridge fires a `subscription-command` invoke on every
 * `subscribe()` and on the `unsubscribe()` it returns; the bridge handler lands
 * here with the invoke event, whose `sender` is the subscribing `webContents`.
 * The records feed exactly one decision: `state-snapshot`'s push targeting cuts
 * its selected windows down to the subscribed ones. A record therefore only
 * ever NARROWS delivery among windows the origin-trust rule already accepts —
 * and a sender whose document would not be a snapshot target is refused here
 * outright, so an untrusted page gains nothing by subscribing.
 *
 * Records clean themselves up: a main-frame navigation or reload drops the
 * record (the fresh document re-subscribes if it wants state, and priming at
 * registration covers the gap), a destroyed `webContents` drops it too, so main
 * never retains a dead reference or pushes into a gone renderer.
 *
 * Electron-free on purpose, like `./snapshot-targets` and `./push-service`: the
 * sender arrives as the same structural seam, so registration, cleanup and
 * priming stay unit-testable without a browser process.
 */
import type { IpcInvokeEvent } from "@lounge/ipc";

import type { WatchSubscriptionCommand } from "../../shared/channels";
import { isSnapshotDocumentUrl } from "./snapshot-targets";

/**
 * The slice of a sending `webContents` the tracker needs.
 *
 * Electron's `WebContents` satisfies this structurally, like `SnapshotWindowLike`
 * satisfies its window counterpart.
 */
export interface SubscriptionSenderLike {
  readonly isDestroyed: () => boolean;
  readonly getURL: () => string;
  readonly on: (
    channel: string,
    listener: (...args: unknown[]) => void
  ) => void;
  /** Detaches one listener, so a watcher can be disposed when its record
   * drops — `WebContents` satisfies this structurally (Node EventEmitter). */
  readonly removeListener: (
    channel: string,
    listener: (...args: unknown[]) => void
  ) => void;
}

export interface SnapshotSubscriptionsPorts {
  /**
   * Gives a window the current payload the moment it first subscribes.
   *
   * Resolved per registration, like the push service's own bridge: priming is
   * the subscriber's convergence point, so a fresh record is worthless without
   * the state that already exists.
   */
  readonly prime: (sender: SubscriptionSenderLike) => void;
  /** The app's renderer output directory, for the shared document predicate. */
  readonly rendererRoot: string;
}

export interface SnapshotSubscriptions {
  /**
   * Applies one subscription command.
   *
   * Commands about other channels are accepted and ignored — only
   * `state-snapshot` delivery is narrowed by records today. A fresh
   * `state-snapshot` subscription (refcount 0 -> 1) primes the sender.
   */
  readonly apply: (
    command: WatchSubscriptionCommand,
    event: IpcInvokeEvent
  ) => void;
  /** Whether a window's `webContents` holds an active `state-snapshot` record. */
  readonly subscribed: (webContents: unknown) => boolean;
}

/**
 * Whether `value` is a sender this tracker can record against.
 *
 * Defensive, like the sender frame reader in `./ipc-senders`: the event comes
 * across the bridge typed as `unknown` sender-wise, and Electron throws when
 * reading a destroyed `webContents`. Anything that does not quack like the
 * slice above — or is already destroyed — is no record at all.
 */
const toSender = (value: unknown): SubscriptionSenderLike | undefined => {
  if (
    typeof value !== "object" ||
    value === null ||
    typeof (value as SubscriptionSenderLike).isDestroyed !== "function" ||
    typeof (value as SubscriptionSenderLike).getURL !== "function" ||
    typeof (value as SubscriptionSenderLike).on !== "function"
  ) {
    return undefined;
  }

  const sender = value as SubscriptionSenderLike;

  try {
    if (sender.isDestroyed()) {
      return undefined;
    }
    // The URL probe is the shape check that matters: a dead frame throws here.
    sender.getURL();
  } catch {
    return undefined;
  }

  return sender;
};

export const createSnapshotSubscriptions = (
  ports: SnapshotSubscriptionsPorts
): SnapshotSubscriptions => {
  /** Reference count per sender: one record per window per active listener. */
  const counts = new Map<SubscriptionSenderLike, number>();

  /** One live watcher pair per sender with a record; the disposer detaches
   * both listeners, so sub -> unsub -> resub cycles never stack stale
   * handlers on a long-lived `webContents`. */
  const watchers = new Map<SubscriptionSenderLike, () => void>();

  const unwatch = (sender: SubscriptionSenderLike): void => {
    watchers.get(sender)?.();
    watchers.delete(sender);
  };

  const drop = (sender: SubscriptionSenderLike): void => {
    counts.delete(sender);
    unwatch(sender);
  };

  /** Watches one record's sender so the record never outlives its document. */
  const watch = (sender: SubscriptionSenderLike): void => {
    // Defensive: replace any watcher a previous record cycle left behind.
    unwatch(sender);
    // A main-frame navigation or reload replaces the document: the fresh page
    // re-subscribes if it wants state and is primed then. In-place (SPA route)
    // navigations keep the document, so they keep the record.
    const onNavigation = (...args: unknown[]): void => {
      // Electron's shape: (event, url, isInPlace, isMainFrame).
      const isInPlace = args[2] as boolean | undefined;
      const isMainFrame = args[3] as boolean | undefined;
      if (isMainFrame === true && isInPlace !== true) {
        drop(sender);
      }
    };
    // Covers the window being closed and the renderer crashing out.
    const onDestroyed = (): void => {
      drop(sender);
    };
    sender.on("did-start-navigation", onNavigation);
    sender.on("destroyed", onDestroyed);
    watchers.set(sender, () => {
      // Removing a listener from inside its own callback is safe: Electron
      // iterates a copy of the listener list.
      sender.removeListener("did-start-navigation", onNavigation);
      sender.removeListener("destroyed", onDestroyed);
    });
  };

  const subscribed = (webContents: unknown): boolean =>
    counts.has(webContents as SubscriptionSenderLike);

  const apply = (
    command: WatchSubscriptionCommand,
    event: IpcInvokeEvent
  ): void => {
    if (command.channel !== "state-snapshot") {
      return;
    }

    const sender = toSender(event.sender);

    if (
      sender === undefined ||
      // The trust rule, enforced again here so it holds even if the sender
      // policy ever misses: a record may only exist for a document a snapshot
      // could already reach. An untrusted origin gains nothing by subscribing.
      !isSnapshotDocumentUrl(sender.getURL(), ports.rendererRoot)
    ) {
      return;
    }

    if (command.action === "subscribe") {
      const previous = counts.get(sender) ?? 0;
      counts.set(sender, previous + 1);
      if (previous === 0) {
        watch(sender);
        // Prime immediately: the subscriber converges on the first message.
        ports.prime(sender);
      }
      return;
    }

    const remaining = (counts.get(sender) ?? 0) - 1;
    if (remaining <= 0) {
      // Full unsubscribe: the record goes and its watcher goes with it.
      drop(sender);
    } else {
      counts.set(sender, remaining);
    }
  };

  return { apply, subscribed };
};
