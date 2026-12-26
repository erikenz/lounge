import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createLoungeStore } from "@lounge/core";
import type { LoungeStore } from "@lounge/core";
import channelDefaults from "@lounge/plugin-channel-defaults";
import { createOverlayService, createPluginContext } from "@lounge/plugin-kit";
import type {
  OverlayWindowFactory,
  PluginContext,
  PluginDefinition,
} from "@lounge/plugin-kit";
import pictureInPicture from "@lounge/plugin-picture-in-picture";
import playbackSpeed from "@lounge/plugin-playback-speed";
import preciseVolume from "@lounge/plugin-precise-volume";
import skipClipboard from "@lounge/plugin-skip-clipboard";
import volumeStep from "@lounge/plugin-volume-step";
import { createConfigStore, createSilentLogger } from "@lounge/store";
import { describe, expect, it } from "vitest";

import { dispatchPanelCommand, SET_CONFIG_ACTION } from "./panel-commands";
import type { PanelCommandTargets } from "./panel-commands";

/** These tests never open a window: an overlay here would be a bug. */
const noOverlays: OverlayWindowFactory = () => {
  throw new Error("panel command tests never open an overlay window");
};

interface Harness {
  readonly ctx: PluginContext;
  readonly stateStore: LoungeStore;
  readonly cleanup: () => Promise<void>;
}

/** A real plugin context over real stores: the command path is not stubbed. */
const createHarness = async (
  definition: PluginDefinition,
  options: { readonly playback?: NonNullable<PluginContext["playback"]> } = {}
): Promise<Harness> => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "lounge-panel-command-test-")
  );
  const configStore = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });
  const stateStore = createLoungeStore();

  return {
    cleanup: async () => {
      await configStore.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    ctx: createPluginContext(definition, {
      configStore,
      overlays: createOverlayService(noOverlays),
      playback: options.playback,
      stateStore,
    }),
    stateStore,
  };
};

const targetsFor = (
  definition: PluginDefinition,
  ctx: PluginContext,
  options: { readonly enabled?: boolean } = {}
): PanelCommandTargets => ({
  context: (pluginId) => (pluginId === definition.id ? ctx : undefined),
  definition: (pluginId) =>
    pluginId === definition.id ? definition : undefined,
  isEnabled: (pluginId) =>
    pluginId === definition.id && options.enabled !== false,
});

describe("panel command contract", () => {
  it("carries every panel handler on its plugin's definition", () => {
    // No app-side table to keep in step: a plugin's actions ship with the
    // definition the app registered, so a new panel action needs no app edit.
    const actionOwners = [
      preciseVolume,
      skipClipboard,
      channelDefaults,
      volumeStep,
      pictureInPicture,
      playbackSpeed,
    ];

    for (const definition of actionOwners) {
      expect(definition.handlePanelCommand).toBeTypeOf("function");
    }
  });

  it("resolves the handler through the registered definition", async () => {
    const calls: string[] = [];
    const definition: PluginDefinition = {
      handlePanelCommand: (_ctx, action) => {
        calls.push(action);
      },
      id: "contract-probe",
      name: "Contract probe",
    };
    const { cleanup, ctx } = await createHarness(definition);

    dispatchPanelCommand(targetsFor(definition, ctx), {
      action: "probe",
      pluginId: definition.id,
    });

    expect(calls).toStrictEqual(["probe"]);

    await cleanup();
  });
});

describe("panel command dispatch", () => {
  it("applies a plugin action through that plugin's own handler", async () => {
    const { cleanup, ctx, stateStore } = await createHarness(preciseVolume);

    dispatchPanelCommand(targetsFor(preciseVolume, ctx), {
      action: "set-volume",
      pluginId: preciseVolume.id,
      value: 0.3,
    });

    expect(stateStore.get().playback.volume).toBeCloseTo(0.3, 5);

    await cleanup();
  });

  it("reaches a stage-5 plugin through its definition, playback seam and all", async () => {
    const entered: string[] = [];
    const { cleanup, ctx } = await createHarness(pictureInPicture, {
      playback: {
        enterPip: () => {
          entered.push("pip");
        },
        setSpeed: () => {
          throw new Error("this test only enters picture-in-picture");
        },
      },
    });

    dispatchPanelCommand(targetsFor(pictureInPicture, ctx), {
      action: "enter-pip",
      pluginId: pictureInPicture.id,
    });

    expect(entered).toStrictEqual(["pip"]);

    await cleanup();
  });

  it("writes a config path for the generic set-config action", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);

    dispatchPanelCommand(targetsFor(preciseVolume, ctx), {
      action: SET_CONFIG_ACTION,
      pluginId: preciseVolume.id,
      value: { path: "step", value: 0.5 },
    });

    expect(ctx.get("step")).toBe(0.5);

    await cleanup();
  });

  it("refuses a config value the plugin's own schema rejects", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);

    expect(() => {
      dispatchPanelCommand(targetsFor(preciseVolume, ctx), {
        action: SET_CONFIG_ACTION,
        pluginId: preciseVolume.id,
        value: { path: "step", value: 5 },
      });
    }).toThrow(/Invalid config/u);
    expect(ctx.get("step")).toBeUndefined();

    await cleanup();
  });

  it("refuses a config value another plugin's schema rejects", async () => {
    const { cleanup, ctx } = await createHarness(channelDefaults);

    expect(() => {
      dispatchPanelCommand(targetsFor(channelDefaults, ctx), {
        action: SET_CONFIG_ACTION,
        pluginId: channelDefaults.id,
        value: { path: "defaults", value: { Quiet: 2 } },
      });
    }).toThrow(/Invalid config/u);

    await cleanup();
  });

  it("refuses a set-config value that is not { path, value }", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const targets = targetsFor(preciseVolume, ctx);

    expect(() => {
      dispatchPanelCommand(targets, {
        action: SET_CONFIG_ACTION,
        pluginId: preciseVolume.id,
        value: 0.5,
      });
    }).toThrow(/needs \{ path, value \}/u);
    expect(() => {
      dispatchPanelCommand(targets, {
        action: SET_CONFIG_ACTION,
        pluginId: preciseVolume.id,
        value: { path: "step" },
      });
    }).toThrow(/needs \{ path, value \}/u);
    expect(() => {
      dispatchPanelCommand(targets, {
        action: SET_CONFIG_ACTION,
        pluginId: preciseVolume.id,
        value: { value: 1 },
      });
    }).toThrow(/needs \{ path, value \}/u);

    await cleanup();
  });

  it("refuses a plugin that is not registered", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);

    expect(() => {
      dispatchPanelCommand(targetsFor(preciseVolume, ctx), {
        action: "set-volume",
        pluginId: "not-a-plugin",
        value: 0.5,
      });
    }).toThrow(/is not registered/u);

    await cleanup();
  });

  it("refuses a plugin that is not enabled", async () => {
    const { cleanup, ctx, stateStore } = await createHarness(preciseVolume);

    expect(() => {
      dispatchPanelCommand(targetsFor(preciseVolume, ctx, { enabled: false }), {
        action: "set-volume",
        pluginId: preciseVolume.id,
        value: 0.5,
      });
    }).toThrow(/is not enabled/u);
    expect(stateStore.get().playback.volume).toBe(1);

    await cleanup();
  });

  it("refuses a plugin whose definition declares no handler", async () => {
    // A plugin that owns no action of its own still accepts `set-config`; every
    // other action is refused loudly rather than silently ignored.
    const definition: PluginDefinition = {
      id: "actionless",
      name: "Actionless",
    };
    const { cleanup, ctx } = await createHarness(definition);

    expect(() => {
      dispatchPanelCommand(targetsFor(definition, ctx), {
        action: "set-volume",
        pluginId: definition.id,
        value: 0.5,
      });
    }).toThrow(/accepts no panel action/u);

    await cleanup();
  });

  it("passes an unknown action to the plugin, which rejects it", async () => {
    const { cleanup, ctx, stateStore } = await createHarness(preciseVolume);

    expect(() => {
      dispatchPanelCommand(targetsFor(preciseVolume, ctx), {
        action: "set-mood",
        pluginId: preciseVolume.id,
        value: 0.5,
      });
    }).toThrow(/unknown action/u);
    expect(stateStore.get().playback.volume).toBe(1);

    await cleanup();
  });
});
