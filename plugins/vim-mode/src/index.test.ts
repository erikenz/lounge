/**
 * The plugin definition and its one job: install the engine, and take it down.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { readConfig } from "./config";
import plugin from "./index";
import { DEFAULT_KEYMAP, VIM_ACTIONS } from "./keymap";
import { createTestContext } from "./test-support/test-context";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("vim-mode definition", () => {
  it("declares the plugin identity and no overlay", () => {
    expect(plugin.id).toBe("vim-mode");
    expect(plugin.name).toBe("Vim mode");
    expect(plugin.overlay).toBeUndefined();
  });

  it("exposes one settings field per action", () => {
    const keys = plugin.settings?.fields.map((field) => field.key);

    expect(keys).toEqual(VIM_ACTIONS.map((action) => `keymap.${action}`));
    for (const field of plugin.settings?.fields ?? []) {
      expect(field.type).toBe("string");
    }
  });
});

describe("vim-mode component", () => {
  it("injects the engine with the stored keymap", async () => {
    const { cleanup, ctx, scripts } = await createTestContext(plugin);

    plugin.component?.(ctx);

    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("__loungeVimInstalled");
    expect(scripts[0]).toContain("const hooks = {");
    expect(scripts[0]).toContain('"scrollDown":"j"');

    await cleanup();
  });

  it("injects the teardown when the plugin is disabled", async () => {
    const { cleanup, ctx, scripts } = await createTestContext(plugin);

    const dispose = plugin.component?.(ctx);
    dispose?.();

    expect(scripts).toHaveLength(2);
    expect(scripts[1]).toContain("__loungeVimTeardown");

    await cleanup();
  });

  it("degrades to inert when the host has no page seam", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => null);
    const { cleanup, ctx } = await createTestContext(plugin, {
      withInject: false,
    });

    expect(ctx.inject).toBeUndefined();
    const dispose = plugin.component?.(ctx);

    expect(dispose).toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();

    await cleanup();
  });

  it("stores only bindings its schema accepts", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    ctx.set("keymap.scrollDown", "n");
    expect(readConfig(ctx).keymap.scrollDown).toBe("n");

    expect(() => ctx.set("keymap.scrollDown", "123")).toThrow(
      /Invalid config/u
    );
    expect(readConfig(ctx).keymap.scrollDown).toBe("n");
    // Untouched actions remain at their defaults through the same schema write.
    expect(readConfig(ctx).keymap.top).toBe(DEFAULT_KEYMAP.top);

    await cleanup();
  });
});
