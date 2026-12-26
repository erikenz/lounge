import { createLoungeStore } from "@lounge/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createPluginContext } from "./context";
import type { PluginContextFactory } from "./context";
import { PluginKitError } from "./errors";
import type { OverlayHandle } from "./overlay";
import { createPluginRegistry } from "./registry";
import {
  createPluginRuntime,
  ENABLED_PLUGINS_CONFIG_ID,
  readEnabledPluginIds,
} from "./runtime";
import { createFakeOverlayFactory } from "./test-support/fake-overlay";
import { createTempConfigStore } from "./test-support/temp-store";
import type { TempConfigStore } from "./test-support/temp-store";
import type { PluginComponent, PluginContext, PluginDefinition } from "./types";

const stores: TempConfigStore[] = [];

const codeOf = async (
  run: () => Promise<unknown>
): Promise<string | undefined> => {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error instanceof PluginKitError ? error.code : undefined;
  }
};

const setup = async (
  definitions: readonly PluginDefinition[],
  ctxFactory?: PluginContextFactory
) => {
  const temp = await createTempConfigStore();
  stores.push(temp);
  const registry = createPluginRegistry();
  for (const definition of definitions) {
    registry.register(definition);
  }
  const stateStore = createLoungeStore();
  const fake = createFakeOverlayFactory();
  const runtime = createPluginRuntime({
    configStore: temp.store,
    ...(ctxFactory === undefined ? {} : { ctxFactory }),
    overlayFactory: fake.factory,
    registry,
    stateStore,
  });
  return { fake, runtime, stateStore, store: temp.store };
};

describe("runtime", () => {
  afterEach(async () => {
    await Promise.all(stores.map((temp) => temp.cleanup()));
    stores.length = 0;
    vi.restoreAllMocks();
  });

  describe("plugin runtime", () => {
    it("runs the component and overlay setup with a context", async () => {
      const contexts: PluginContext[] = [];
      const handles: OverlayHandle[] = [];
      const windowLoaded = Promise.resolve();
      const { fake, runtime, stateStore, store } = await setup([
        {
          component: (ctx) => {
            contexts.push(ctx);
          },
          id: "clock",
          name: "Clock",
          overlay: async (ctx) => {
            handles.push(
              ctx.overlay("panel", {
                height: 120,
                html: "<p>tick</p>",
                width: 300,
              })
            );
            // Stand-in for "wait until the overlay window finished loading".
            await windowLoaded;
          },
        },
      ]);

      await runtime.enable("clock");

      expect(contexts).toHaveLength(1);
      expect(contexts[0]?.stateStore).toBe(stateStore);
      expect(contexts[0]?.configStore).toBe(store);
      expect(handles[0]?.name).toBe("panel");
      expect(fake.windows()).toHaveLength(1);
      expect(fake.windows()[0]?.options.width).toBe(300);
      expect(runtime.enabled()).toStrictEqual(["clock"]);
    });

    it("uses the injected context factory", async () => {
      const built: string[] = [];
      const ctxFactory: PluginContextFactory = (definition, deps) => {
        built.push(definition.id);
        return createPluginContext(definition, deps);
      };
      const { runtime } = await setup(
        [{ id: "clock", name: "Clock" }],
        ctxFactory
      );

      await runtime.enable("clock");

      expect(built).toStrictEqual(["clock"]);
    });

    it("is idempotent: enabling twice runs the component once", async () => {
      const component = vi.fn<PluginComponent>();
      const { runtime } = await setup([
        { component, id: "clock", name: "Clock" },
      ]);

      await runtime.enable("clock");
      await runtime.enable("clock");

      expect(component).toHaveBeenCalledOnce();
      expect(runtime.enabled()).toStrictEqual(["clock"]);
    });

    it("rejects an unknown plugin id", async () => {
      const { runtime } = await setup([{ id: "clock", name: "Clock" }]);

      await expect(codeOf(() => runtime.enable("missing"))).resolves.toBe(
        "unknown-plugin"
      );
    });

    it("enables dependencies before the dependent plugin", async () => {
      const order: string[] = [];
      const { runtime } = await setup([
        {
          component: () => {
            order.push("lyrics");
          },
          id: "lyrics",
          name: "Lyrics",
        },
        {
          component: () => {
            order.push("karaoke");
          },
          dependencies: ["lyrics"],
          id: "karaoke",
          name: "Karaoke",
        },
      ]);

      await runtime.enable("karaoke");

      expect(order).toStrictEqual(["lyrics", "karaoke"]);
      expect(runtime.enabled()).toStrictEqual(["lyrics", "karaoke"]);
    });

    it("disable runs the plugin's disposer and closes its overlays", async () => {
      const first = vi.fn<(...args: unknown[]) => unknown>();
      const second = vi.fn<(...args: unknown[]) => unknown>();
      const { fake, runtime } = await setup([
        {
          component: (ctx) => {
            ctx.overlay("panel", { height: 100, width: 200 });
            return first;
          },
          id: "clock",
          name: "Clock",
        },
        {
          component: () => second,
          dependencies: ["clock"],
          id: "helper",
          name: "Helper",
        },
      ]);

      await runtime.enable("helper");
      runtime.disable("helper");

      expect(second).toHaveBeenCalledOnce();
      expect(first).not.toHaveBeenCalled();
      expect(fake.windows()[0]?.closeCount()).toBe(0);
      expect(runtime.enabled()).toStrictEqual(["clock"]);

      runtime.disable("clock");

      expect(first).toHaveBeenCalledOnce();
      expect(fake.windows()[0]?.closeCount()).toBe(1);
      expect(runtime.enabled()).toStrictEqual([]);
    });

    it("disable on a plugin that is not enabled is a no-op", async () => {
      const disposer = vi.fn<(...args: unknown[]) => unknown>();
      const { runtime } = await setup([
        { component: () => disposer, id: "clock", name: "Clock" },
      ]);

      expect(() => {
        runtime.disable("clock");
      }).not.toThrow();
      expect(disposer).not.toHaveBeenCalled();
      expect(runtime.enabled()).toStrictEqual([]);
    });

    it("persists the enable list through the config store", async () => {
      const { runtime, store } = await setup([{ id: "clock", name: "Clock" }]);

      await runtime.enable("clock");

      expect(store.getPluginConfig(ENABLED_PLUGINS_CONFIG_ID)).toStrictEqual({
        enabled: ["clock"],
      });
      expect(readEnabledPluginIds(store)).toStrictEqual(["clock"]);

      runtime.disable("clock");

      expect(store.getPluginConfig(ENABLED_PLUGINS_CONFIG_ID)).toStrictEqual({
        enabled: [],
      });
      expect(readEnabledPluginIds(store)).toStrictEqual([]);
    });

    it("keeps the persisted list across dispose so the choice survives shutdown", async () => {
      const { runtime, store } = await setup([{ id: "clock", name: "Clock" }]);
      await runtime.enable("clock");

      runtime.dispose();

      expect(readEnabledPluginIds(store)).toStrictEqual(["clock"]);
      expect(runtime.enabled()).toStrictEqual([]);
    });

    it("dispose tears down every enabled plugin, newest first", async () => {
      const teardownOrder: string[] = [];
      const { fake, runtime } = await setup([
        {
          component: (ctx) => {
            ctx.overlay("clock", { height: 100, width: 200 });
            return () => {
              teardownOrder.push("clock");
            };
          },
          id: "clock",
          name: "Clock",
        },
        {
          component: (ctx) => {
            ctx.overlay("helper", { height: 100, width: 200 });
            return () => {
              teardownOrder.push("helper");
            };
          },
          id: "helper",
          name: "Helper",
        },
      ]);

      await runtime.enable("clock");
      await runtime.enable("helper");
      runtime.dispose();

      expect(teardownOrder).toStrictEqual(["helper", "clock"]);
      expect(fake.windows().every((window) => window.closeCount() === 1)).toBe(
        true
      );
      expect(runtime.enabled()).toStrictEqual([]);
      await expect(codeOf(() => runtime.enable("clock"))).resolves.toBe(
        "disposed"
      );
    });

    it("dispose is idempotent: a second call tears nothing down twice", async () => {
      const { fake, runtime } = await setup([
        {
          component: (ctx) => {
            ctx.overlay("panel", { height: 100, width: 200 });
          },
          id: "panel-plugin",
          name: "Panel plugin",
        },
      ]);

      await runtime.enable("panel-plugin");
      runtime.dispose();
      runtime.dispose();

      expect(fake.windows().map((window) => window.closeCount())).toStrictEqual(
        [1]
      );
      expect(runtime.enabled()).toStrictEqual([]);
    });

    it("rolls back when a component throws", async () => {
      const { fake, runtime, store } = await setup([
        {
          component: (ctx) => {
            ctx.overlay("panel", { height: 100, width: 200 });
            throw new Error("boom");
          },
          id: "broken",
          name: "Broken",
        },
      ]);

      await expect(runtime.enable("broken")).rejects.toThrow("boom");
      expect(runtime.enabled()).toStrictEqual([]);
      expect(fake.windows()[0]?.closeCount()).toBe(1);
      expect(readEnabledPluginIds(store)).toStrictEqual([]);
    });

    it("throws when a plugin opens an overlay without an injected factory", async () => {
      const temp = await createTempConfigStore();
      stores.push(temp);
      const registry = createPluginRegistry();
      registry.register({
        component: (ctx) => {
          ctx.overlay("panel", { height: 100, width: 200 });
        },
        id: "clock",
        name: "Clock",
      });
      const runtime = createPluginRuntime({
        configStore: temp.store,
        registry,
        stateStore: createLoungeStore(),
      });

      await expect(runtime.enable("clock")).rejects.toThrow(/overlay/u);
      expect(runtime.enabled()).toStrictEqual([]);
    });

    it("isolates a throwing disposer: disable still returns, overlay closed, error logged", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const teardownBomb = new Error("teardown bomb");
      const { fake, runtime } = await setup([
        {
          component: (ctx) => {
            ctx.overlay("panel", { height: 100, width: 200 });
            return () => {
              throw teardownBomb;
            };
          },
          id: "clock",
          name: "Clock",
        },
      ]);
      await runtime.enable("clock");

      expect(() => {
        runtime.disable("clock");
      }).not.toThrow();

      // The overlay close is the point: the disposer list is already gone by the
      // time a disposer throws, so a skipped close is a ghost window forever.
      expect(fake.windows()[0]?.closeCount()).toBe(1);
      expect(runtime.enabled()).toStrictEqual([]);
      expect(errorSpy).toHaveBeenCalledWith(
        "[plugin-kit] plugin teardown failed",
        { error: teardownBomb, pluginId: "clock" }
      );
    });

    it("dispose keeps draining the other plugins after a throwing disposer", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const tornDown: string[] = [];
      const { fake, runtime } = await setup([
        {
          component: (ctx) => {
            ctx.overlay("panel", { height: 100, width: 200 });
            return () => {
              tornDown.push("clock");
              throw new Error("teardown bomb");
            };
          },
          id: "clock",
          name: "Clock",
        },
        {
          component: (ctx) => {
            ctx.overlay("panel", { height: 100, width: 200 });
            return () => {
              tornDown.push("helper");
            };
          },
          id: "helper",
          name: "Helper",
        },
      ]);
      await runtime.enable("clock");
      await runtime.enable("helper");

      expect(() => {
        runtime.dispose();
      }).not.toThrow();

      expect(tornDown).toStrictEqual(["helper", "clock"]);
      expect(fake.windows().map((window) => window.closeCount())).toStrictEqual(
        [1, 1]
      );
      expect(runtime.enabled()).toStrictEqual([]);
    });

    it("rolls a failed enable back even when its disposer throws", async () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const teardownBomb = new Error("teardown bomb");
      const { fake, runtime, store } = await setup([
        {
          component: (ctx) => {
            ctx.overlay("panel", { height: 100, width: 200 });
            return () => {
              throw teardownBomb;
            };
          },
          id: "broken",
          name: "Broken",
          overlay: () => {
            throw new Error("setup bomb");
          },
        },
      ]);

      // The original failure is what surfaces, not the teardown's.
      await expect(runtime.enable("broken")).rejects.toThrow("setup bomb");

      expect(runtime.enabled()).toStrictEqual([]);
      expect(fake.windows()[0]?.closeCount()).toBe(1);
      expect(readEnabledPluginIds(store)).toStrictEqual([]);
      expect(errorSpy).toHaveBeenCalledWith(
        "[plugin-kit] plugin teardown failed",
        { error: teardownBomb, pluginId: "broken" }
      );
    });
  });
});
