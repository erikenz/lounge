import { createLoungeStore, isRecord } from "@lounge/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createPluginContext, readPluginConfigDefaults } from "./context";
import type { PluginContextDeps } from "./context";
import { PluginKitError } from "./errors";
import { createOverlayService } from "./overlay";
import { createFakeOverlayFactory } from "./test-support/fake-overlay";
import { looseSchema } from "./test-support/loose-schema";
import { createTempConfigStore } from "./test-support/temp-store";
import type { TempConfigStore } from "./test-support/temp-store";
import type { ConfigSchemaLike, PluginDefinition } from "./types";

const stores: TempConfigStore[] = [];

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

/** Structural stand-in for a zod object, as a plugin would supply it. */
const volumeSchema: ConfigSchemaLike = {
  safeParse: (value) => {
    if (!isRecord(value) || !isInteger(value.volume)) {
      return { success: false };
    }
    return { success: true, data: { volume: value.volume } };
  },
};

const codeOf = (run: () => void): string | undefined => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof PluginKitError ? error.code : undefined;
  }
};

const setup = async (
  definition: Omit<PluginDefinition, "name"> & { name?: string },
  seams: Pick<PluginContextDeps, "notify" | "requests" | "transport"> = {}
) => {
  const temp = await createTempConfigStore();
  stores.push(temp);
  const deps = {
    configStore: temp.store,
    overlays: createOverlayService(createFakeOverlayFactory().factory),
    stateStore: createLoungeStore(),
    ...seams,
  };
  const ctx = createPluginContext({ name: definition.id, ...definition }, deps);
  return { ctx, deps, store: temp.store };
};

describe("context", () => {
  afterEach(async () => {
    await Promise.all(
      stores.map(async (temp) => {
        await temp.cleanup();
      })
    );
    stores.length = 0;
  });

  describe("plugin context config", () => {
    it("round-trips a value through plugin-scoped config", async () => {
      const { ctx, store } = await setup({
        config: { schema: looseSchema },
        id: "demo",
      });

      ctx.set("theme", "dark");

      expect(ctx.get("theme")).toBe("dark");
      expect(store.getPluginConfig("demo")).toStrictEqual({ theme: "dark" });
    });

    it("supports nested paths and creates intermediate objects", async () => {
      const { ctx, store } = await setup({
        config: { schema: looseSchema },
        id: "demo",
      });

      ctx.set("editor.fontSize", 14);
      ctx.set("editor.lineHeight", 20);

      expect(ctx.get("editor.fontSize")).toBe(14);
      expect(ctx.get("editor")).toStrictEqual({ fontSize: 14, lineHeight: 20 });
      expect(store.getPluginConfig("demo")).toStrictEqual({
        editor: { fontSize: 14, lineHeight: 20 },
      });
    });

    it("keeps plugin config slices isolated", async () => {
      const { ctx, deps, store } = await setup({
        config: { schema: looseSchema },
        id: "editor",
      });
      const other = createPluginContext(
        { config: { schema: looseSchema }, id: "lyrics", name: "Lyrics" },
        deps
      );

      ctx.set("theme", "dark");
      other.set("theme", "light");

      expect(ctx.get("theme")).toBe("dark");
      expect(other.get("theme")).toBe("light");
      expect(store.getPluginConfig("editor")).toStrictEqual({ theme: "dark" });
      expect(store.getPluginConfig("lyrics")).toStrictEqual({ theme: "light" });
    });

    it("stores schema-valid config and rejects invalid values", async () => {
      const { ctx, store } = await setup({
        config: { schema: volumeSchema },
        id: "volume",
      });

      ctx.set("volume", 3);

      expect(ctx.get("volume")).toBe(3);
      expect(store.getPluginConfig("volume")).toStrictEqual({ volume: 3 });
      expect(
        codeOf(() => {
          ctx.set("volume", "loud");
        })
      ).toBe("invalid-config");
      expect(store.getPluginConfig("volume")).toStrictEqual({ volume: 3 });
    });

    it("refuses to write when the plugin declares no config", async () => {
      const { ctx, store } = await setup({ id: "demo" });
      const write = (): void => {
        ctx.set("theme", "dark");
      };

      expect(codeOf(write)).toBe("invalid-config");
      // Rejected before the write, so nothing reached the document.
      expect(store.getPluginConfig("demo")).toBeUndefined();
    });

    it("rejects paths that could pollute the config object", async () => {
      const { ctx } = await setup({ id: "demo" });

      expect(codeOf(() => ctx.get("__proto__.polluted"))).toBe("invalid-path");
      expect(
        codeOf(() => {
          ctx.set("", 1);
        })
      ).toBe("invalid-path");
      expect(
        codeOf(() => {
          ctx.set("editor..size", 1);
        })
      ).toBe("invalid-path");
    });

    it("rejects values that would not survive a JSON round-trip", async () => {
      const { ctx } = await setup({ id: "demo" });

      expect(
        codeOf(() => {
          ctx.set("callback", () => {});
        })
      ).toBe("invalid-value");
    });

    it("returns undefined for a missing path", async () => {
      const { ctx } = await setup({ id: "demo" });

      expect(ctx.get("missing")).toBeUndefined();
      expect(ctx.get("missing.deeper")).toBeUndefined();
    });

    it("exposes the state and config stores it was built with", async () => {
      const { ctx, deps, store } = await setup({ id: "demo" });

      expect(ctx.stateStore).toBe(deps.stateStore);
      expect(ctx.configStore).toBe(store);
    });

    it("notifies its own namespace on config changes", async () => {
      const { ctx, store } = await setup({
        config: { schema: looseSchema },
        id: "demo",
      });
      const changes: unknown[] = [];
      const unsubscribe = ctx.onConfigChange(() => {
        changes.push([ctx.get("theme"), ctx.get("editor.fontSize")]);
      });

      ctx.set("theme", "dark");

      expect(changes).toStrictEqual([["dark", undefined]]);

      // A write outside the document (nothing actually changed) stays silent.
      ctx.set("theme", "dark");

      expect(changes).toStrictEqual([["dark", undefined]]);

      // A nested path in the same namespace still notifies.
      ctx.set("editor.fontSize", 14);

      expect(changes).toStrictEqual([
        ["dark", undefined],
        ["dark", 14],
      ]);

      unsubscribe();
      ctx.set("theme", "light");

      expect(changes).toStrictEqual([
        ["dark", undefined],
        ["dark", 14],
      ]);

      await store.dispose();
    });

    it("does not notify one plugin for another plugin's config change", async () => {
      const { ctx, deps, store } = await setup({
        config: { schema: looseSchema },
        id: "editor",
      });
      const other = createPluginContext(
        { config: { schema: looseSchema }, id: "lyrics", name: "Lyrics" },
        deps
      );
      const listener = vi.fn<(...args: unknown[]) => unknown>();
      ctx.onConfigChange(listener);

      other.set("theme", "dark");
      store.set("volume", 0.3);

      expect(listener).not.toHaveBeenCalled();

      // The plugin's own write is the one that gets through.
      ctx.set("theme", "dark");

      expect(listener).toHaveBeenCalledOnce();

      await store.dispose();
    });
  });

  describe("plugin context seams", () => {
    it("leaves both optional seams absent when the host provides none", async () => {
      const { ctx } = await setup({ id: "demo" });

      expect(ctx.transport).toBeUndefined();
      expect(ctx.requests).toBeUndefined();
      expect(ctx.notify).toBeUndefined();
      expect("transport" in ctx).toBe(false);
      expect("requests" in ctx).toBe(false);
      expect("notify" in ctx).toBe(false);
    });

    it("forwards the transport seam unchanged", async () => {
      const transport = { send: vi.fn<(...args: unknown[]) => unknown>() };
      const { ctx } = await setup({ id: "demo" }, { transport });

      ctx.transport?.send("next");

      expect(ctx.transport).toBe(transport);
      expect(transport.send).toHaveBeenCalledWith("next");
      expect(ctx.requests).toBeUndefined();
    });

    it("forwards the request-blocking seam unchanged", async () => {
      const requests = {
        block: vi.fn<(...args: unknown[]) => unknown>(),
        unblock: vi.fn<(...args: unknown[]) => unknown>(),
      };
      const { ctx } = await setup({ id: "demo" }, { requests });

      ctx.requests?.block("*://*.youtube.com/pagead/*");

      expect(ctx.requests).toBe(requests);
      expect(requests.block).toHaveBeenCalledWith("*://*.youtube.com/pagead/*");
      expect(ctx.transport).toBeUndefined();
    });

    it("forwards the notification seam unchanged", async () => {
      const notify = { show: vi.fn<(...args: unknown[]) => unknown>() };
      const { ctx } = await setup({ id: "demo" }, { notify });

      ctx.notify?.show("Track", "Channel");

      expect(ctx.notify).toBe(notify);
      expect(notify.show).toHaveBeenCalledWith("Track", "Channel");
      expect(ctx.transport).toBeUndefined();
    });
  });

  describe(readPluginConfigDefaults, () => {
    it("returns what the plugin's schema produces for an empty document", () => {
      const data = { autoOpenPanel: false, minutes: 30 };
      const definition: PluginDefinition = {
        config: { schema: { safeParse: () => ({ data, success: true }) } },
        id: "demo",
        name: "Demo",
      };

      expect(readPluginConfigDefaults(definition)).toStrictEqual(data);
    });

    it("returns undefined when the plugin has no config schema", () => {
      expect(
        readPluginConfigDefaults({ id: "demo", name: "Demo" })
      ).toBeUndefined();
    });

    it("returns undefined when the schema cannot parse an empty document", () => {
      const failing: PluginDefinition = {
        config: { schema: { safeParse: () => ({ success: false }) } },
        id: "demo",
        name: "Demo",
      };
      const bodyless: PluginDefinition = {
        config: { schema: { safeParse: () => ({ success: true }) } },
        id: "demo",
        name: "Demo",
      };

      expect(readPluginConfigDefaults(failing)).toBeUndefined();
      expect(readPluginConfigDefaults(bodyless)).toBeUndefined();
    });
  });
});
