/**
 * `notifications`: one desktop toast per track change.
 *
 * The component follows the store the same way the other track-reactive plugins
 * do — a track start is a `videoId` change that actually plays — and hands the
 * wording to the host through the optional `ctx.notify` seam. That seam is the
 * only reason this plugin can exist: Electron's `Notification` lives in the
 * main process, so a plugin never imports it. A host without the seam (a bare
 * kit, a unit test) leaves the plugin silent instead of failing.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { z } from "zod";

import {
  ENABLED_PATH,
  readEnabled,
  readShowAuthor,
  SHOW_AUTHOR_PATH,
  toastBody,
} from "./toast";

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { notify } = ctx;
  if (notify === undefined) {
    // Feature detection, once per enable: the seam is missing, so there is
    // nothing to attach and nothing to dispose.
    console.info(
      "[notifications] this host provides no notification seam; track toasts stay off"
    );
    return undefined;
  }

  let lastVideoId = ctx.stateStore.get().track?.videoId ?? null;
  // The track a toast is still owed to. A `videoId` change alone is not a start:
  // on load YT Music restores the queue while nothing is playing, and the core
  // seeds the first item as the queue anchor. Toasting that would announce a
  // song the user never started, so the toast waits for the first state in which
  // the same track is not paused.
  let pendingVideoId: string | null = null;

  return ctx.stateStore.subscribe((state) => {
    const { playback, track } = state;
    if (track === null) {
      return;
    }
    if (track.videoId !== lastVideoId) {
      lastVideoId = track.videoId;
      pendingVideoId = track.videoId;
    }
    if (pendingVideoId !== track.videoId || playback.paused) {
      return;
    }
    pendingVideoId = null;
    if (!readEnabled(ctx)) {
      return;
    }
    // Fire-and-forget: a toast the desktop refuses is the app's problem to log,
    // not this plugin's to retry.
    notify.show(track.title, toastBody(track, readShowAuthor(ctx)));
  });
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      enabled: z.boolean().default(true),
      showAuthor: z.boolean().default(true),
    }),
  },
  description: "Shows a desktop notification whenever a new track starts.",
  id: "notifications",
  name: "Notifications",
  // No overlay: a toast is the OS's window, and the app opens no panel for it.
  settings: {
    fields: [
      {
        key: ENABLED_PATH,
        label: "Show track notifications",
        type: "boolean",
      },
      {
        key: SHOW_AUTHOR_PATH,
        label: "Include the channel in the notification",
        type: "boolean",
      },
    ],
  },
};

export default plugin;
