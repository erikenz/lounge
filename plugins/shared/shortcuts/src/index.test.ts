import type { PluginContextDeps } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

import plugin from "./index";
import { createTestContext } from "./test-support";

/** A `ctx.keys` fake that records what the component registered. */
interface KeyRegistry {
  readonly handlers: Map<string, () => void>;
  readonly registered: () => readonly string[];
  readonly unregistered: () => readonly string[];
}

const createKeyRegistry = (): KeyRegistry => {
  const handlers = new Map<string, () => void>();
  const unregistered: string[] = [];
  return {
    handlers,
    registered: () => [...handlers.keys()],
    unregistered: () => unregistered,
  };
};

/** The seam object a test hands to the context factory, over that registry. */
const keysSeam = (registry: KeyRegistry): PluginContextDeps["keys"] => ({
  register: (accelerator, handler) => {
    registry.handlers.set(accelerator, handler);
  },
  unregister: (accelerator) => {
    registry.handlers.delete(accelerator);
  },
});

const transportSeam = (
  send: (action: "play" | "pause" | "next" | "previous") => void
): PluginContextDeps["transport"] => ({ send });

describe("shortcuts component", () => {
  it("registers the three defaults and sends the matching transport actions", async () => {
    const registry = createKeyRegistry();
    const send = vi.fn<(...args: unknown[]) => unknown>();
    const { cleanup, ctx } = await createTestContext(plugin, {
      keys: keysSeam(registry),
      transport: transportSeam(send),
    });

    const dispose = plugin.component?.(ctx);

    expect(registry.registered()).toStrictEqual([
      "MediaPlayPause",
      "MediaNextTrack",
      "MediaPreviousTrack",
    ]);

    registry.handlers.get("MediaNextTrack")?.();
    registry.handlers.get("MediaPreviousTrack")?.();

    expect(send).toHaveBeenNthCalledWith(1, "next");
    expect(send).toHaveBeenNthCalledWith(2, "previous");

    // Paused by default -> the key plays.
    registry.handlers.get("MediaPlayPause")?.();

    expect(send).toHaveBeenLastCalledWith("play");

    // Playing -> the same key pauses.
    const { playback } = ctx.stateStore.get();
    ctx.stateStore.update({ playback: { ...playback, paused: false } });
    registry.handlers.get("MediaPlayPause")?.();

    expect(send).toHaveBeenLastCalledWith("pause");

    if (typeof dispose === "function") {
      dispose();
    }
    await cleanup();
  });

  it("uses the configured accelerators", async () => {
    const registry = createKeyRegistry();
    const { cleanup, ctx } = await createTestContext(plugin, {
      keys: keysSeam(registry),
      transport: transportSeam(vi.fn<(...args: unknown[]) => unknown>()),
    });

    ctx.set("next", "CommandOrControl+Alt+N");
    plugin.component?.(ctx);

    expect(registry.registered()).toContain("CommandOrControl+Alt+N");
    expect(registry.registered()).not.toContain("MediaNextTrack");

    await cleanup();
  });

  it("unregisters every accelerator it registered when disposed", async () => {
    const registry = createKeyRegistry();
    const { cleanup, ctx } = await createTestContext(plugin, {
      keys: keysSeam(registry),
      transport: transportSeam(vi.fn<(...args: unknown[]) => unknown>()),
    });

    const dispose = plugin.component?.(ctx);
    if (typeof dispose === "function") {
      dispose();
    }

    expect(registry.registered()).toStrictEqual([]);

    await cleanup();
  });

  it("binds one handler per accelerator when two kinds share a key", async () => {
    const registry = createKeyRegistry();
    const send = vi.fn<(...args: unknown[]) => unknown>();
    const { cleanup, ctx } = await createTestContext(plugin, {
      keys: keysSeam(registry),
      transport: transportSeam(send),
    });

    ctx.set("next", "MediaPlayPause");
    ctx.set("previous", "MediaPlayPause");
    plugin.component?.(ctx);

    expect(registry.registered()).toStrictEqual(["MediaPlayPause"]);

    // The first binding wins: play/pause (paused by default, so "play"), not next.
    registry.handlers.get("MediaPlayPause")?.();

    expect(send).toHaveBeenLastCalledWith("play");

    await cleanup();
  });

  it("binds nothing when the host has no shortcut registry", async () => {
    const send = vi.fn<(...args: unknown[]) => unknown>();
    const { cleanup, ctx } = await createTestContext(plugin, {
      transport: transportSeam(send),
    });

    expect(plugin.component?.(ctx)).toBeUndefined();

    await cleanup();
  });

  it("binds nothing when the host has no transport seam", async () => {
    const registry = createKeyRegistry();
    const { cleanup, ctx } = await createTestContext(plugin, {
      keys: keysSeam(registry),
    });

    expect(plugin.component?.(ctx)).toBeUndefined();
    expect(registry.registered()).toStrictEqual([]);

    await cleanup();
  });
});
