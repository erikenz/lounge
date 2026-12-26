import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createLoungeStore } from "@lounge/core";
import { createOverlayService, createPluginContext } from "@lounge/plugin-kit";
import type {
  OverlayWindowFactory,
  PluginContextDeps,
} from "@lounge/plugin-kit";
import { createConfigStore, createSilentLogger } from "@lounge/store";
import { describe, expect, it, vi } from "vitest";

import plugin from "./index";

/** A factory that is never called: SponsorBlock opens no overlay windows. */
const neverOverlay: OverlayWindowFactory = () => {
  throw new Error("SponsorBlock does not open overlay windows");
};

interface HarnessOptions {
  readonly dialogs: NonNullable<PluginContextDeps["dialogs"]>;
  readonly extensions: NonNullable<PluginContextDeps["extensions"]>;
  readonly disableSelf?: () => void;
}

const createHarness = async (options: HarnessOptions) => {
  const directory = await mkdtemp(path.join(tmpdir(), "lounge-sponsorblock-"));
  const configStore = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });
  const ctx = createPluginContext(plugin, {
    configStore,
    dialogs: options.dialogs,
    disableSelf: options.disableSelf,
    extensions: options.extensions,
    overlays: createOverlayService(neverOverlay),
    stateStore: createLoungeStore(),
  });
  return {
    cleanup: async () => {
      await configStore.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    configStore,
    ctx,
  };
};

describe("sponsorblock component consent and install flow", () => {
  it("asks for consent, then loads the extension and reloads the page", async () => {
    const message = vi.fn<NonNullable<PluginContextDeps["dialogs"]>["message"]>(
      () => Promise.resolve(0)
    );
    const load = vi.fn<NonNullable<PluginContextDeps["extensions"]>["load"]>(
      () => Promise.resolve({ id: "extension-id", ok: true })
    );
    const reload =
      vi.fn<NonNullable<PluginContextDeps["extensions"]>["reload"]>();
    const unload = vi.fn<
      NonNullable<PluginContextDeps["extensions"]>["unload"]
    >(() => true);
    const harness = await createHarness({
      dialogs: { message, openExternal: () => Promise.resolve() },
      extensions: { load, reload, unload },
    });
    try {
      const dispose = plugin.component?.(harness.ctx);
      await vi.waitFor(() => {
        expect(load).toHaveBeenCalledOnce();
      });

      expect(message).toHaveBeenCalledOnce();
      expect(harness.ctx.get("consentGiven")).toBe(true);
      expect(load).toHaveBeenCalledWith(
        expect.objectContaining({ pinnedTag: "6.1.7" })
      );
      expect(reload).toHaveBeenCalledOnce();

      dispose?.();

      expect(unload).toHaveBeenCalledWith("extension-id");
      expect(reload).toHaveBeenCalledTimes(2);
    } finally {
      await harness.cleanup();
    }
  });

  it("leaves nothing downloaded and disables the plugin when consent is declined", async () => {
    const message = vi.fn<NonNullable<PluginContextDeps["dialogs"]>["message"]>(
      () => Promise.resolve(2)
    );
    const load = vi.fn<NonNullable<PluginContextDeps["extensions"]>["load"]>(
      () => Promise.resolve({ id: "extension-id", ok: true })
    );
    const disableSelf = vi.fn<(...args: unknown[]) => unknown>();
    const harness = await createHarness({
      dialogs: { message, openExternal: () => Promise.resolve() },
      extensions: {
        load,
        reload: vi.fn<NonNullable<PluginContextDeps["extensions"]>["reload"]>(),
        unload: () => true,
      },
      disableSelf,
    });
    try {
      plugin.component?.(harness.ctx);
      await vi.waitFor(() => {
        expect(disableSelf).toHaveBeenCalledOnce();
      });

      expect(load).not.toHaveBeenCalled();
      expect(harness.ctx.get("consentGiven")).toBeUndefined();
    } finally {
      await harness.cleanup();
    }
  });

  it("reports a failure and retries when the user asks", async () => {
    const message = vi
      .fn<NonNullable<PluginContextDeps["dialogs"]>["message"]>()
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);
    const load = vi
      .fn<NonNullable<PluginContextDeps["extensions"]>["load"]>()
      .mockResolvedValueOnce({ failure: "download", ok: false })
      .mockResolvedValueOnce({ id: "extension-id", ok: true });
    const reload =
      vi.fn<NonNullable<PluginContextDeps["extensions"]>["reload"]>();
    const harness = await createHarness({
      dialogs: { message, openExternal: () => Promise.resolve() },
      extensions: { load, reload, unload: () => true },
    });
    try {
      plugin.component?.(harness.ctx);
      await vi.waitFor(() => {
        expect(load).toHaveBeenCalledTimes(2);
      });

      expect(message).toHaveBeenCalledTimes(2);
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      await harness.cleanup();
    }
  });
});
