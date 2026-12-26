import type { PluginContext, PluginContextDeps } from "@lounge/plugin-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CANCEL_ACTION, handlePanelCommand, START_ACTION } from "./commands";
import plugin, { OPEN_PANEL_ACTION } from "./index";
import { createTestContext } from "./test-support";

const transportSeam = (
  send: (action: "play" | "pause" | "next" | "previous") => void
): PluginContextDeps["transport"] => ({ send });

/**
 * Enables the component under fake timers.
 *
 * The component captures `Date.now` and `setInterval` when it is built, so the
 * fake clock has to be installed first — then advancing it is exactly how the
 * component experiences a minute passing. Installing it twice would drop the
 * intervals already scheduled, hence the guard.
 */
const enable = (ctx: PluginContext): (() => void) | undefined => {
  if (!vi.isFakeTimers()) {
    vi.useFakeTimers();
  }
  return plugin.component?.(ctx) ?? undefined;
};

describe("index", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("sleep-timer component", () => {
    it("pauses playback when the timer reaches zero, once", async () => {
      const send = vi.fn<(...args: unknown[]) => unknown>();
      const { cleanup, ctx } = await createTestContext(plugin, {
        transport: transportSeam(send),
      });
      const dispose = enable(ctx);

      handlePanelCommand(ctx, START_ACTION, 1);
      vi.advanceTimersByTime(59_000);

      expect(send).not.toHaveBeenCalled();

      vi.advanceTimersByTime(2000);

      expect(send).toHaveBeenCalledExactlyOnceWith("pause");

      // The interval is gone: nothing else is sent as time keeps passing.
      vi.advanceTimersByTime(600_000);

      expect(send).toHaveBeenCalledOnce();

      dispose?.();
      vi.useRealTimers();
      await cleanup();
    });

    it("sends nothing when the timer is cancelled", async () => {
      const send = vi.fn<(...args: unknown[]) => unknown>();
      const { cleanup, ctx } = await createTestContext(plugin, {
        transport: transportSeam(send),
      });
      const dispose = enable(ctx);

      handlePanelCommand(ctx, START_ACTION, 1);
      vi.advanceTimersByTime(30_000);
      handlePanelCommand(ctx, CANCEL_ACTION, undefined);

      vi.advanceTimersByTime(600_000);

      expect(send).not.toHaveBeenCalled();

      dispose?.();
      vi.useRealTimers();
      await cleanup();
    });

    it("restarts from the new length instead of keeping the old deadline", async () => {
      const send = vi.fn<(...args: unknown[]) => unknown>();
      const { cleanup, ctx } = await createTestContext(plugin, {
        transport: transportSeam(send),
      });
      const dispose = enable(ctx);

      handlePanelCommand(ctx, START_ACTION, 1);
      vi.advanceTimersByTime(30_000);
      handlePanelCommand(ctx, START_ACTION, 2);

      // Past the first deadline, well before the second.
      vi.advanceTimersByTime(61_000);

      expect(send).not.toHaveBeenCalled();

      vi.advanceTimersByTime(60_000);

      expect(send).toHaveBeenCalledExactlyOnceWith("pause");

      dispose?.();
      vi.useRealTimers();
      await cleanup();
    });

    it("releases the interval and the subscription on dispose", async () => {
      const send = vi.fn<(...args: unknown[]) => unknown>();
      const { cleanup, ctx } = await createTestContext(plugin, {
        transport: transportSeam(send),
      });
      const dispose = enable(ctx);

      handlePanelCommand(ctx, START_ACTION, 1);
      vi.advanceTimersByTime(30_000);
      dispose?.();

      // Neither the old deadline nor a fresh command can reach a torn-down timer.
      vi.advanceTimersByTime(600_000);
      handlePanelCommand(ctx, START_ACTION, 1);
      vi.advanceTimersByTime(600_000);

      expect(send).not.toHaveBeenCalled();

      vi.useRealTimers();
      await cleanup();
    });

    it("warns once and keeps running when the host has no transport seam", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {
        // Silenced: this case is the warning itself.
      });
      const { cleanup, ctx } = await createTestContext(plugin);

      const dispose = enable(ctx);

      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("no transport seam")
      );

      handlePanelCommand(ctx, START_ACTION, 1);
      vi.advanceTimersByTime(120_000);

      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toContain("cannot pause playback");

      dispose?.();
      vi.useRealTimers();
      warn.mockRestore();
      await cleanup();
    });

    it("keeps separate deadlines for separate enablements", async () => {
      const first = vi.fn<(...args: unknown[]) => unknown>();
      const second = vi.fn<(...args: unknown[]) => unknown>();
      const one = await createTestContext(plugin, {
        transport: transportSeam(first),
      });
      const two = await createTestContext(plugin, {
        transport: transportSeam(second),
      });

      const disposeOne = enable(one.ctx);
      const disposeTwo = enable(two.ctx);

      handlePanelCommand(one.ctx, START_ACTION, 1);
      handlePanelCommand(two.ctx, START_ACTION, 3);

      vi.advanceTimersByTime(61_000);

      expect(first).toHaveBeenCalledExactlyOnceWith("pause");
      expect(second).not.toHaveBeenCalled();

      vi.advanceTimersByTime(120_000);

      expect(second).toHaveBeenCalledExactlyOnceWith("pause");

      disposeOne?.();
      disposeTwo?.();
      vi.useRealTimers();
      await one.cleanup();
      await two.cleanup();
    });
  });

  describe("sleep-timer definition", () => {
    // Regression: the panel handler used to live only on the module export, so
    // the dispatcher rejected every panel action (issue #56).
    it("declares its panel command handler", () => {
      expect(plugin.handlePanelCommand).toBeTypeOf("function");
    });

    // The app menu derives its "Open … panel" entries from this property alone,
    // so a missing opener would remove the panel from the menu for good.
    it("declares an on-demand panel opener", () => {
      expect(plugin.openPanel).toBeTypeOf("function");
    });
  });

  describe("sleep-timer overlay", () => {
    it("opens nothing at startup by default", async () => {
      const { cleanup, ctx, overlays } = await createTestContext(plugin);

      await plugin.overlay?.(ctx);

      expect(overlays).toHaveLength(0);

      await cleanup();
    });

    it("opens one 280x150 panel at startup when auto-open is armed", async () => {
      const { cleanup, ctx, overlays } = await createTestContext(plugin);

      ctx.set("autoOpenPanel", true);
      await plugin.overlay?.(ctx);

      expect(overlays).toHaveLength(1);
      expect(overlays[0]?.options.width).toBe(280);
      expect(overlays[0]?.options.height).toBe(150);

      await cleanup();
    });
  });

  describe("sleep-timer panel open", () => {
    it("opens the panel on demand, with the config off", async () => {
      const { cleanup, ctx, overlays } = await createTestContext(plugin);

      plugin.openPanel?.(ctx);

      expect(overlays).toHaveLength(1);
      expect(overlays[0]?.html()).toContain("Sleep timer");

      await cleanup();
    });

    it("opens from the open-panel command and tolerates a second request", async () => {
      const { cleanup, ctx, overlays } = await createTestContext(plugin);

      // Reached the way the app reaches it: off the plugin's own definition.
      expect(() => {
        plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
        plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
      }).not.toThrow();
      expect(overlays).toHaveLength(1);

      await cleanup();
    });

    it("keeps a started countdown running after the panel window closes", async () => {
      const send =
        vi.fn<(action: "play" | "pause" | "next" | "previous") => void>();
      const { cleanup, ctx, overlays } = await createTestContext(plugin, {
        transport: transportSeam(send),
      });
      const dispose = enable(ctx);

      plugin.openPanel?.(ctx);
      handlePanelCommand(ctx, START_ACTION, 1);
      overlays[0]?.close();
      vi.advanceTimersByTime(61_000);

      expect(send).toHaveBeenCalledExactlyOnceWith("pause");

      dispose?.();
      vi.useRealTimers();
      await cleanup();
    });
  });
});
