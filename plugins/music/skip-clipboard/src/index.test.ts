import type { Track } from "@lounge/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import plugin, { OPEN_PANEL_ACTION } from "./index";
import { readSkipList, recordSkip } from "./skip-list";
import { createTestContext } from "./test-support";

const track = (videoId: string, author = "Channel"): Track => ({
  author,
  lengthSeconds: 200,
  thumbnails: [],
  title: `Track ${videoId}`,
  videoId,
});

describe("index", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("skip-clipboard definition", () => {
    it("publishes the contract id and a config schema", () => {
      expect(plugin.id).toBe("skip-clipboard");
      expect(plugin.config?.schema?.safeParse({}).success).toBe(true);
    });
  });

  describe("skip-clipboard component", () => {
    it("warns once and drops the entry when a listed track starts", async () => {
      const { cleanup, ctx, stateStore } = await createTestContext(plugin);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      recordSkip(ctx, "listed");

      const disposer = plugin.component?.(ctx);
      stateStore.update({ track: track("listed") });

      expect(warn).toHaveBeenCalledOnce();
      expect(readSkipList(ctx)).toStrictEqual([]);

      if (typeof disposer === "function") {
        disposer();
      }
      await cleanup();
    });

    it("leaves the list alone for a track it does not know", async () => {
      const { cleanup, ctx, stateStore } = await createTestContext(plugin);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      const disposer = plugin.component?.(ctx);
      stateStore.update({ track: track("other") });

      expect(warn).not.toHaveBeenCalled();
      expect(readSkipList(ctx)).toStrictEqual([]);

      if (typeof disposer === "function") {
        disposer();
      }
      await cleanup();
    });

    it("ignores repeated snapshots of the same track and stops on dispose", async () => {
      const { cleanup, ctx, stateStore } = await createTestContext(plugin);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      recordSkip(ctx, "listed");

      const disposer = plugin.component?.(ctx);
      stateStore.update({ track: track("listed") });
      stateStore.update({ track: track("listed") });

      expect(warn).toHaveBeenCalledOnce();

      if (typeof disposer === "function") {
        disposer();
      }
      recordSkip(ctx, "later");
      stateStore.update({ track: track("later") });

      expect(warn).toHaveBeenCalledOnce();

      await cleanup();
    });
  });

  describe("skip-clipboard overlay", () => {
    it("stays closed at startup by default", async () => {
      const { cleanup, ctx, overlays } = await createTestContext(plugin);

      await plugin.overlay?.(ctx);

      expect(overlays).toHaveLength(0);

      await cleanup();
    });

    it("renders the current label, the button and the list size when armed", async () => {
      const { cleanup, ctx, overlays, stateStore } =
        await createTestContext(plugin);
      stateStore.update({ track: track("abc", "Nils Frahm") });
      recordSkip(ctx, "abc");

      ctx.set("autoOpenPanel", true);
      await plugin.overlay?.(ctx);

      const html = overlays[0]?.html() ?? "";

      expect(overlays[0]?.options.width).toBe(280);
      expect(overlays[0]?.options.height).toBe(140);
      expect(html).toContain("Track abc — Nils Frahm");
      expect(html).toContain("Copy &amp; mark skip");
      expect(html).toContain("1 on the skip list");
      expect(html).toContain("navigator.clipboard.writeText");

      await cleanup();
    });

    it("escapes metadata instead of letting it close the markup", async () => {
      const { cleanup, ctx, overlays, stateStore } =
        await createTestContext(plugin);
      stateStore.update({ track: track("abc", "<script>alert(1)</script>") });

      ctx.set("autoOpenPanel", true);
      await plugin.overlay?.(ctx);

      const html = overlays[0]?.html() ?? "";

      expect(html).not.toContain("<script>alert(1)</script>");
      expect(html).toContain("&lt;script&gt;");

      await cleanup();
    });

    it("opens on demand and ignores a second request", async () => {
      const { cleanup, ctx, overlays } = await createTestContext(plugin);

      // Reached the way the app reaches it: off the plugin's own definition.
      expect(() => {
        plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
        plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
      }).not.toThrow();
      expect(overlays).toHaveLength(1);

      await cleanup();
    });
  });
});
