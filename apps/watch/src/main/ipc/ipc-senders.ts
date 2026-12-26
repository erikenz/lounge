/**
 * Who may invoke what: the sender half of the IPC policy.
 *
 * Every window the app opens runs the same sandboxed preload. Under current
 * Electron that preload runs only in a window's main frame: subframes receive
 * preloads only with `nodeIntegrationInSubFrames`, which Lounge never sets, so
 * the cross-origin ad and measurement iframes the music page embeds do not get
 * `window.lounge`. The `isMainFrame` guard in {@link isAllowedSender} remains as
 * defense-in-depth in case that Electron behavior changes. The bridge itself
 * cannot tell frames apart: `createMainBridge` is deliberately Electron-free,
 * so it discards the invoke event (its first argument) and only validates
 * payloads.
 *
 * This module is that missing check, kept out of `@lounge/ipc` on purpose: which
 * window may do what is the app's trust model, not the transport's. The app wraps
 * the `ipcMain` it hands to the bridge, so a channel's policy is consulted before
 * the bridge validates a payload, let alone runs a handler.
 *
 * The policy is a table, so adding a renderer->main channel means deciding its
 * trust once. A channel that is not in the table accepts no sender at all.
 */
import { createFailure } from "@lounge/ipc";
import type { IpcMainLike, IpcRejected } from "@lounge/ipc";
import { isAppDocumentUrl } from "@lounge/shell/app-document";

import { isYouTubeUrl } from "../../shared/youtube-origin";

/** Where a channel's invokers may come from. */
export type SenderTrust =
  | "local-app-document"
  | "watch-origin"
  | "app-or-watch";

/**
 * Channel -> trust.
 *
 * Panel commands are a window's own conversation with main: they come from the
 * `data:` overlay panels the app itself shipped, and — since the lyrics layer
 * grew its own in-page picker — from the music page too. That widening costs
 * the page nothing it did not already have: `settings-command` (music-origin)
 * already lets it enable plugins and write any of their config paths, and a
 * plugin command is the same kind of write aimed at one plugin. The settings
 * dialog and update toast are rendered into the music page, so their channels
 * (`settings-command`, `update-command`, `update-toast-command`, `app-command`)
 * and the video reports come from the music origin and nowhere else. The
 * threat-model ceiling of that trust is documented at the channel definitions
 * in `@lounge/ipc` (`channels.ts`); main stays the validation authority either
 * way.
 *
 * `subscription-command` is the preload bridge's own bookkeeping: a record can
 * only narrow pushed delivery among windows the snapshot targeting rule already
 * accepts, so its senders are exactly those documents or the music origin — the
 * same set {@link isSnapshotTarget} admits. What a record may actually narrow
 * is enforced again in `snapshot-subscriptions.ts`, so a policy miss here can
 * never widen delivery.
 */
export const CHANNEL_SENDER_TRUST: Readonly<Record<string, SenderTrust>> = {
  "app-command": "watch-origin",
  "plugin-command": "app-or-watch",
  "plugin-page-request": "watch-origin",
  "settings-command": "watch-origin",
  "subscription-command": "app-or-watch",
  "update-command": "watch-origin",
  "update-toast-command": "watch-origin",
  "video-event": "watch-origin",
  "video-health": "watch-origin",
};

/** What the targeting rule needs: the app's own renderer output directory. */
export interface SenderPolicyOptions {
  /** Absolute path the local renderer pages were bundled into. */
  readonly rendererRoot: string;
}

/** The parts of an invoke event's sender frame the policy reads. */
export interface SenderFrame {
  /** Whether the frame is its window's top document. */
  readonly isMainFrame: boolean;
  /** The frame's URL as Electron reports it; may be empty or unparseable. */
  readonly url: string;
}

/** The slice of an invoke event and its frame this module touches. */
interface InvokeEventLike {
  readonly senderFrame?: SenderFrameLike | null;
}

interface SenderFrameLike {
  /** `null` for a window's top document; a frame otherwise. */
  readonly parent?: unknown;
  readonly url?: unknown;
}

/**
 * Reads the sender frame off an invoke event.
 *
 * Everything here is defensive because the event is typed `unknown` by the bridge
 * and because Electron's `senderFrame` is `null` once the frame is gone and throws
 * when read after it navigated. An event whose frame cannot be read is reported as
 * no frame, which the policy rejects.
 */
const readSenderFrame = (event: unknown): SenderFrame | undefined => {
  try {
    const frame = (event as InvokeEventLike | null | undefined)?.senderFrame;

    if (typeof frame?.url !== "string") {
      return undefined;
    }

    return { isMainFrame: frame.parent === null, url: frame.url };
  } catch {
    return undefined;
  }
};

/**
 * Whether a sender frame may invoke `channel`.
 *
 * Three questions, in order: does the channel have a trust level at all, can the
 * frame be identified, and is it the window's top document. Only then does the
 * channel's own rule run. A subframe is rejected even when its URL would pass —
 * settings and panel commands are a window's conversation with main, and a page
 * can put a `data:` iframe inside itself.
 */
export const isAllowedSender = (
  channel: string,
  frame: SenderFrame | undefined,
  options: SenderPolicyOptions
): boolean => {
  const trust = CHANNEL_SENDER_TRUST[channel];

  if (trust === undefined || frame === undefined || !frame.isMainFrame) {
    return false;
  }

  if (trust === "watch-origin") {
    return isYouTubeUrl(frame.url);
  }

  const isOwnDocument = isAppDocumentUrl(frame.url, options.rendererRoot);
  // `app-or-watch` widens `local-app-document` by exactly the watch origin:
  // the union is the set of senders a snapshot could already reach.
  return trust === "app-or-watch"
    ? isOwnDocument || isYouTubeUrl(frame.url)
    : isOwnDocument;
};

/**
 * A refusal shaped exactly like the bridge's own.
 *
 * It reuses the `unknown-channel` code rather than adding a wire code: the
 * envelope stays what it always was, and a frame that must not use a channel has
 * no business learning from the answer that the channel exists. The log line is
 * where the real reason goes.
 */
const refuseSender = (
  channel: string,
  frame: SenderFrame | undefined
): IpcRejected => {
  console.warn(
    "[lounge-watch] refused IPC sender",
    channel,
    frame?.url ?? "(no sender frame)"
  );

  return {
    error: createFailure(
      "unknown-channel",
      channel,
      `Channel "${channel}" is not available to this sender.`
    ),
    ok: false,
  };
};

/**
 * Wraps an `ipcMain` so every invoke listener checks its channel's sender policy
 * first.
 *
 * The bridge registers through the returned object and never sees this module; a
 * rejected sender is answered before the payload is validated, which is also what
 * the bridge-level test pins down.
 */
export const withSenderPolicy = (
  ipcMain: IpcMainLike,
  options: SenderPolicyOptions
): IpcMainLike => ({
  handle: (channel, listener) => {
    ipcMain.handle(channel, async (event, payload) => {
      const frame = readSenderFrame(event);

      if (!isAllowedSender(channel, frame, options)) {
        return refuseSender(channel, frame);
      }

      return await listener(event, payload);
    });
  },
});
