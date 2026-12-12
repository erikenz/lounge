/**
 * Who may invoke what: the sender half of the IPC policy.
 *
 * Every window the app opens runs the same sandboxed preload, and Electron runs a
 * sandboxed preload in EVERY frame of every window — the cross-origin ad and
 * measurement iframes the music page embeds included. `contextBridge` therefore
 * hands `window.lounge` to those frames too, and the bridge itself cannot tell
 * them apart: `createMainBridge` is deliberately Electron-free, so it discards the
 * invoke event (its first argument) and only validates payloads.
 *
 * This module is that missing check, kept out of `@lounge/ipc` on purpose: which
 * window may do what is the app's trust model, not the transport's. The app wraps
 * the `ipcMain` it hands to the bridge, so a channel's policy is consulted before
 * the bridge validates a payload, let alone runs a handler.
 *
 * The policy is a table, so adding a renderer->main channel means deciding its
 * trust once. A channel that is not in the table accepts no sender at all.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createFailure } from "@lounge/ipc";
import type { IpcMainLike, IpcRejected } from "@lounge/ipc";

import { isMusicUrl } from "../shared/music-origin";

/** Where a channel's invokers may come from. */
export type SenderTrust =
  | "local-app-document"
  | "music-origin"
  | "app-or-music";

/**
 * Channel -> trust.
 *
 * Settings, panel and update-setting commands are a window's own conversation
 * with main, so they come from documents the app itself shipped: our `file:`
 * pages and the `data:` overlay panels. Video reports describe the music page's
 * `<video>` element, and the update toast is rendered into that page, so those
 * channels come from the music origin and nowhere else.
 *
 * `subscription-command` is the preload bridge's own bookkeeping: a record can
 * only narrow pushed delivery among windows the snapshot targeting rule already
 * accepts, so its senders are exactly those documents or the music origin — the
 * same set {@link isSnapshotTarget} admits. What a record may actually narrow
 * is enforced again in `snapshot-subscriptions.ts`, so a policy miss here can
 * never widen delivery.
 */
export const CHANNEL_SENDER_TRUST: Readonly<Record<string, SenderTrust>> = {
  "plugin-command": "local-app-document",
  "settings-command": "local-app-document",
  "subscription-command": "app-or-music",
  "update-command": "local-app-document",
  "update-toast-command": "music-origin",
  "video-event": "music-origin",
  "video-health": "music-origin",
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
 * Whether this URL is a document the app ships: a `file:` page under the app's
 * renderer output, or a `data:text/html` overlay panel.
 *
 * A panel is loaded as a `data:` URL (`toOverlayDataUrl` in the plugin kit), so it
 * has to be accepted; a `data:` document has an opaque origin, so there is nothing
 * else to compare. The main-frame requirement in {@link isAllowedSender} is what
 * keeps that from also accepting a `data:` iframe a remote page embeds.
 */
const isLocalAppDocumentUrl = (url: URL, rendererRoot: string): boolean => {
  if (url.protocol === "data:") {
    return url.pathname.toLowerCase().startsWith("text/html");
  }

  if (url.protocol !== "file:") {
    return false;
  }

  let filePath: string;

  try {
    filePath = fileURLToPath(url);
  } catch {
    return false;
  }

  const relative = path.relative(
    path.resolve(rendererRoot),
    path.resolve(filePath)
  );

  // `..` means "outside the renderer output" and an absolute path a different
  // drive; both are somebody else's file.
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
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

  if (trust === "music-origin") {
    return isMusicUrl(frame.url);
  }

  try {
    const isOwnDocument = isLocalAppDocumentUrl(
      new URL(frame.url),
      options.rendererRoot
    );
    // `app-or-music` widens `local-app-document` by exactly the music origin:
    // the union is the set of senders a snapshot could already reach.
    return trust === "app-or-music"
      ? isOwnDocument || isMusicUrl(frame.url)
      : isOwnDocument;
  } catch {
    return false;
  }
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
    "[lounge-music] refused IPC sender",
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
