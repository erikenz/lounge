/**
 * The plugin definition and its one job: install the engine, and take it down.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { readConfig } from "./config";
import plugin from "./index";
import { DEFAULT_KEYMAP, VIM_ACTIONS } from "./keymap";
import { createTestContext } from "./test-support/test-context";

describe("index", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("vim-mode definition", () => {
    it("declares the plugin identity and no overlay", () => {
      expect(plugin.id).toBe("vim-mode");
      expect(plugin.name).toBe("Vim mode");
      expect(plugin.overlay).toBeUndefined();
    });

    it("exposes a hint action select, then one settings field per action", () => {
      const fields = plugin.settings?.fields ?? [];

      expect(fields[0]?.key).toBe("hintAction");
      expect(fields[0]?.type).toBe("select");
      expect(fields.slice(1).map((field) => field.key)).toStrictEqual(
        VIM_ACTIONS.map((action) => `keymap.${action}`)
      );

      for (const field of fields.slice(1)) {
        expect(field.type).toBe("string");
      }
    });

    it("offers exactly the hint actions the schema accepts", () => {
      const field = plugin.settings?.fields[0];

      expect(field?.type === "select" ? field.options : []).toStrictEqual([
        { label: "Focus only", value: "focus" },
        { label: "Click (links and buttons)", value: "click" },
      ]);
    });
  });

  describe("vim-mode component", () => {
    it("injects the engine with the stored keymap and hint action", async () => {
      const { cleanup, ctx, scripts } = await createTestContext(plugin);

      plugin.component?.(ctx);

      expect(scripts).toHaveLength(1);
      expect(scripts[0]).toContain("__loungeVimInstalled");
      expect(scripts[0]).toContain("const hooks = {");
      expect(scripts[0]).toContain('"scrollDown":"j"');
      expect(scripts[0]).toContain('"hintAction":"focus"');

      await cleanup();
    });

    it("installs the stored hint action", async () => {
      const { cleanup, ctx, scripts } = await createTestContext(plugin);

      ctx.set("hintAction", "click");
      plugin.component?.(ctx);

      expect(scripts[0]).toContain('"hintAction":"click"');

      await cleanup();
    });

    it("refuses a hint action its schema does not know", async () => {
      const { cleanup, ctx } = await createTestContext(plugin);

      expect(() => {
        ctx.set("hintAction", "hover");
      }).toThrow(/Invalid config/u);
      expect(readConfig(ctx).hintAction).toBe("focus");

      await cleanup();
    });

    it("hands the seam one script and no reload switch", async () => {
      const { cleanup, ctx, scripts } = await createTestContext(plugin);

      plugin.component?.(ctx);

      // A reload is the app seam's decision, taken from what each plugin last
      // delivered, so disabling this plugin can never disarm another one.
      expect(scripts).toHaveLength(1);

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
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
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

      expect(() => {
        ctx.set("keymap.scrollDown", "123");
      }).toThrow(/Invalid config/u);
      expect(readConfig(ctx).keymap.scrollDown).toBe("n");
      // Untouched actions remain at their defaults through the same schema write.
      expect(readConfig(ctx).keymap.top).toBe(DEFAULT_KEYMAP.top);

      await cleanup();
    });
  });
});
