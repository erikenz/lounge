/**
 * The push service: one implementation of "send a payload to the windows a
 * targeting rule selects, guarded, and re-send it when such a window finishes
 * loading".
 *
 * `index.ts` used to re-implement this trio — destroyed-guards + bridge send +
 * warn, then a `did-finish-load` priming hook — for each of `state-snapshot`,
 * `plugin-state` and `update-state`, plus the `browser-window-created` hook that
 * primed them. Every new pushed state had to copy all of it.
 *
 * ADR 14's two-channel trust split is untouched: this service only changes how a
 * payload reaches `bridge.send`, never which channel goes where. The targeting
 * rules (`select`) stay exactly the call sites' existing predicates —
 * `selectSnapshotTargets` keeps its own tests, and the service composes them.
 *
 * Generic over the channel registry, so the payload a `register` call hands in
 * is type-checked against that channel's own schema; a test exercises the same
 * guarantee against a two-channel toy registry.
 *
 * Electron-free on purpose, like `./snapshot-targets`: windows arrive as the
 * same structural seam, so the guards and priming stay unit-testable without a
 * browser process.
 */
import type {
  ChannelRegistry,
  MainBridge,
  PayloadOf,
  SubscribableChannelKeys,
} from "@lounge/ipc";

import type { SnapshotWindowLike } from "./snapshot-targets";

/** The bridge surface the service uses: the single-target and broadcast sends. */
type SendBridge<TRegistry extends ChannelRegistry> = Pick<
  MainBridge<TRegistry>,
  "send" | "sendAll"
>;

type PushChannel<TRegistry extends ChannelRegistry> =
  SubscribableChannelKeys<TRegistry>;

export interface PushChannelOptions<P> {
  /**
   * Which windows receive this channel, in push order.
   *
   * The existing targeting predicates are handed in unchanged; a destroyed
   * window is skipped by the service itself, so a `select` may stay pure.
   */
  readonly select: (
    windows: readonly SnapshotWindowLike[]
  ) => readonly SnapshotWindowLike[];
  /**
   * The payload for one push, built at push time.
   *
   * `undefined` means nothing to send yet (no live core, no runtime, no
   * controller) — the push is a no-op, like the guard clauses it replaces.
   */
  readonly payload: () => P | undefined;
  /** Re-push to freshly loaded selected windows. */
  readonly primeOnLoad?: boolean;
}

interface RegisteredPush {
  readonly primeOnLoad: boolean;
  /** The channel's own push, with its payload type bound. */
  readonly run: () => void;
  /** The same push, targeted at one window. */
  readonly sendTo: (target: SnapshotWindowLike) => void;
}

export interface PushService<TRegistry extends ChannelRegistry> {
  /** Registers one channel's targeting and priming rule. */
  readonly register: <C extends PushChannel<TRegistry>>(
    channel: C,
    options: PushChannelOptions<PayloadOf<TRegistry[C]>>
  ) => void;
  /** Pushes one channel's current payload to its selected windows. */
  readonly push: (channel: PushChannel<TRegistry>) => void;
  /**
   * Pushes one channel's current payload to exactly one window.
   *
   * For a window a `select` rule cannot name yet: a settings window created
   * before the instance tracking it is assigned still gets its first
   * `plugin-state` at its own load, targeted at itself.
   */
  readonly pushTo: (
    target: SnapshotWindowLike,
    channel: PushChannel<TRegistry>
  ) => void;
  /**
   * Gives a window the load hooks of every primed channel (or just `channels`).
   *
   * A window created after `browser-window-created` is registered is primed by
   * that hook; a window that exists before it — the music window — is primed
   * here, naming its channels, which is also how a channel keeps its old
   * priming set rather than growing one.
   */
  readonly primeWindow: (
    window: SnapshotWindowLike,
    channels?: readonly PushChannel<TRegistry>[]
  ) => void;
}

export interface PushServicePorts<TRegistry extends ChannelRegistry> {
  /** Resolved per push: the bridge is created after the service. */
  readonly bridge: () => SendBridge<TRegistry> | undefined;
  /** The windows one push may select from. */
  readonly windows: () => readonly SnapshotWindowLike[];
  /** Sink for a channel whose payload a window refused. */
  readonly warn: (
    channel: PushChannel<TRegistry>,
    code: string,
    message: string
  ) => void;
}

export const createPushService = <TRegistry extends ChannelRegistry>(
  ports: PushServicePorts<TRegistry>
): PushService<TRegistry> => {
  const registered = new Map<PushChannel<TRegistry>, RegisteredPush>();

  const register = <C extends PushChannel<TRegistry>>(
    channel: C,
    options: PushChannelOptions<PayloadOf<TRegistry[C]>>
  ): void => {
    /** Sends the current payload to one target, guarded; the shared send. */
    const sendTo = (target: SnapshotWindowLike): void => {
      const bridge = ports.bridge();
      if (bridge === undefined) {
        return;
      }
      const payload = options.payload();
      if (payload === undefined) {
        return;
      }
      if (target.isDestroyed() || target.webContents.isDestroyed()) {
        return;
      }
      const result = bridge.send(target.webContents, channel, payload);
      if (!result.ok) {
        ports.warn(channel, result.error.code, result.error.message);
      }
    };
    registered.set(channel, {
      primeOnLoad: options.primeOnLoad === true,
      run: () => {
        // Targets first, before any payload work: with nothing selected there
        // is nothing to build, so a broadcast with no audience costs nothing —
        // and a select may stay pure, the destroyed-window guard lives here.
        const targets = options
          .select(ports.windows())
          .filter(
            (target) =>
              !target.isDestroyed() && !target.webContents.isDestroyed()
          );
        if (targets.length === 0) {
          return;
        }
        const bridge = ports.bridge();
        if (bridge === undefined) {
          return;
        }
        // One payload per broadcast, validated once by the bridge's
        // `sendAll`, fanned out to every surviving target.
        const payload = options.payload();
        if (payload === undefined) {
          return;
        }
        const result = bridge.sendAll(
          targets.map((target) => target.webContents),
          channel,
          payload
        );
        if (!result.ok) {
          ports.warn(channel, result.error.code, result.error.message);
        }
      },
      sendTo,
    });
  };

  return {
    register,
    push: (channel) => {
      registered.get(channel)?.run();
    },
    pushTo: (target, channel) => {
      registered.get(channel)?.sendTo(target);
    },
    primeWindow: (window, names) => {
      for (const [channel, entry] of registered) {
        if (!entry.primeOnLoad) {
          continue;
        }
        if (names !== undefined && !names.includes(channel)) {
          continue;
        }
        // A reload keeps the window object, so this hook re-pushes on every
        // document load, exactly like the per-window hooks it replaces.
        window.webContents.on("did-finish-load", () => {
          entry.run();
        });
      }
    },
  };
};
