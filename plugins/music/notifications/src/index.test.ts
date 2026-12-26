import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import {
  createTestContext,
  seedQueueAnchor,
  startTrack,
  track,
} from "./test-support";

const withContext = async (
  run: (context: Awaited<ReturnType<typeof createTestContext>>) => void,
  options?: { readonly withSeam?: boolean }
): Promise<void> => {
  const context = await createTestContext(plugin, options);
  try {
    run(context);
  } finally {
    await context.cleanup();
  }
};

describe("notifications definition", () => {
  it("publishes the contract id, defaults and settings", () => {
    expect(plugin.id).toBe("notifications");
    expect(plugin.config?.schema?.safeParse({})).toEqual({
      success: true,
      data: { enabled: true, showAuthor: true },
    });
    expect(describeSettings(plugin)).toEqual({
      fields: [
        {
          key: "enabled",
          label: "Show track notifications",
          type: "boolean",
        },
        {
          key: "showAuthor",
          label: "Include the channel in the notification",
          type: "boolean",
        },
      ],
    });
  });

  it("opens no overlay", () => {
    expect(plugin.overlay).toBeUndefined();
  });
});

describe("notifications component", () => {
  it("shows one toast per track change", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      plugin.component?.(ctx);

      startTrack(stateStore, track("one", "Quiet"));

      expect(toasts).toEqual([{ body: "Quiet", title: "Track one" }]);
    });
  });

  it("stays quiet for the track that is already playing", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      startTrack(stateStore, track("one"));
      plugin.component?.(ctx);

      startTrack(stateStore, track("one"));

      expect(toasts).toEqual([]);
    });
  });

  it("stays quiet for the queue anchor a cold launch seeds", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      plugin.component?.(ctx);

      // Nothing is playing yet: the anchor is a queue position, not a start.
      seedQueueAnchor(stateStore, track("anchor"));

      expect(toasts).toEqual([]);
    });
  });

  it("notifies once the seeded track is actually started", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      plugin.component?.(ctx);
      seedQueueAnchor(stateStore, track("anchor"));

      startTrack(stateStore, track("anchor"));

      expect(toasts).toEqual([{ body: "Channel", title: "Track anchor" }]);
    });
  });

  it("stays quiet for a track change while playback is paused", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      plugin.component?.(ctx);
      startTrack(stateStore, track("one"));

      // A skip in a paused page switches the track without starting it.
      stateStore.update({
        playback: { ...stateStore.get().playback, paused: true },
        track: track("two"),
      });

      expect(toasts).toHaveLength(1);
    });
  });

  it("does not fire twice for the same track", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      plugin.component?.(ctx);

      startTrack(stateStore, track("one"));
      // A later patch on the same track (a pause, a seek) is not a track change.
      startTrack(stateStore, track("one"));

      expect(toasts).toHaveLength(1);
    });
  });

  it("stays quiet while the config mutes it", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      ctx.set("enabled", false);
      plugin.component?.(ctx);

      startTrack(stateStore, track("one"));

      expect(toasts).toEqual([]);

      ctx.set("enabled", true);
      startTrack(stateStore, track("two"));

      expect(toasts).toEqual([{ body: "Channel", title: "Track two" }]);
    });
  });

  it("omits the author when showAuthor is false", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      ctx.set("showAuthor", false);
      plugin.component?.(ctx);

      startTrack(stateStore, track("one", "Quiet"));

      expect(toasts).toEqual([{ body: "", title: "Track one" }]);
    });
  });

  it("is a no-op without the notification seam", async () => {
    await withContext(
      ({ ctx, stateStore, toasts }) => {
        const disposer = plugin.component?.(ctx);

        startTrack(stateStore, track("one"));

        expect(toasts).toEqual([]);
        expect(disposer).toBeUndefined();
      },
      { withSeam: false }
    );
  });

  it("stops notifying once disposed", async () => {
    await withContext(({ ctx, stateStore, toasts }) => {
      const disposer = plugin.component?.(ctx);
      disposer?.();

      startTrack(stateStore, track("one"));

      expect(toasts).toEqual([]);
    });
  });
});
