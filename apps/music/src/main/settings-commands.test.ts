import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createLoungeStore } from "@lounge/core";
import type { SettingsCommand } from "@lounge/ipc";
import { createOverlayService, createPluginContext } from "@lounge/plugin-kit";
import type {
  OverlayWindowFactory,
  PluginContext,
  PluginDefinition,
} from "@lounge/plugin-kit";
import preciseVolume from "@lounge/plugin-precise-volume";
import { createConfigStore, createSilentLogger } from "@lounge/store";
import { describe, expect, it, vi } from "vitest";

import {
  dispatchSettingsCommand,
  RESET_CONFIG_ACTION,
  SET_CONFIG_ACTION,
} from "./settings-commands";
import type { SettingsCommandTargets } from "./settings-commands";

/** These tests never open a window: an overlay here would be a bug. */
const noOverlays: OverlayWindowFactory = () => {
  throw new Error("settings command tests never open an overlay window");
};

/**
 * A definition that declares DOM injection. No first-party plugin does today, and
 * the capability is the one thing the confirmation rule keys on, so the fixture
 * is the shipped definition with that one field added.
 */
const injecting: PluginDefinition = {
  ...preciseVolume,
  capabilities: { dom: true },
};

interface Harness {
  readonly ctx: PluginContext;
  readonly cleanup: () => Promise<void>;
}

/** A real plugin context over real stores: the write path is not stubbed. */
const createHarness = async (
  definition: PluginDefinition
): Promise<Harness> => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "lounge-settings-command-test-")
  );
  const configStore = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });

  return {
    cleanup: async () => {
      await configStore.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    ctx: createPluginContext(definition, {
      configStore,
      overlays: createOverlayService(noOverlays),
      stateStore: createLoungeStore(),
    }),
  };
};

interface TargetsOptions {
  readonly enabled?: boolean;
  readonly context?: boolean;
}

interface Recording {
  readonly targets: SettingsCommandTargets;
  readonly calls: readonly string[];
}

const targetsFor = (
  definition: PluginDefinition,
  ctx: PluginContext,
  options: TargetsOptions = {}
): Recording => {
  const calls: string[] = [];
  const targets: SettingsCommandTargets = {
    configStore: ctx.configStore,
    context: (pluginId) =>
      options.context === false || pluginId !== definition.id ? undefined : ctx,
    definition: (pluginId) =>
      pluginId === definition.id ? definition : undefined,
    disable: (pluginId) => {
      calls.push(`disable:${pluginId}`);
    },
    enable: (pluginId) => {
      calls.push(`enable:${pluginId}`);
      return Promise.resolve();
    },
    isEnabled: (pluginId) =>
      pluginId === definition.id && options.enabled !== false,
  };
  return { calls, targets };
};

const run = (recording: Recording, command: SettingsCommand): Promise<void> =>
  dispatchSettingsCommand(recording.targets, command);

describe("settings command dispatch", () => {
  it("enables a plugin through the runtime", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx, { enabled: false });

    await run(recording, { action: "enable", pluginId: preciseVolume.id });

    expect(recording.calls).toStrictEqual([`enable:${preciseVolume.id}`]);

    await cleanup();
  });

  it("refuses to enable an injecting plugin unless the warning was confirmed", async () => {
    const { cleanup, ctx } = await createHarness(injecting);

    for (const command of [
      { action: "enable", pluginId: injecting.id },
      { action: "enable", confirmedWarning: false, pluginId: injecting.id },
    ] satisfies readonly SettingsCommand[]) {
      const recording = targetsFor(injecting, ctx, { enabled: false });

      // oxlint-disable-next-line no-await-in-loop
      await expect(run(recording, command)).rejects.toThrow(
        /needs the warning confirmed/u
      );
      expect(recording.calls).toStrictEqual([]);
    }
    await cleanup();
  });

  it("enables an injecting plugin once the window confirms the warning", async () => {
    const { cleanup, ctx } = await createHarness(injecting);
    const recording = targetsFor(injecting, ctx, { enabled: false });

    await run(recording, {
      action: "enable",
      confirmedWarning: true,
      pluginId: injecting.id,
    });

    expect(recording.calls).toStrictEqual([`enable:${injecting.id}`]);

    await cleanup();
  });

  it("never asks a plain plugin for a confirmation", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx, { enabled: false });

    await run(recording, {
      action: "enable",
      pluginId: preciseVolume.id,
    });

    expect(recording.calls).toStrictEqual([`enable:${preciseVolume.id}`]);

    await cleanup();
  });

  it("does not re-enable a plugin that is already running", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx);

    await run(recording, { action: "enable", pluginId: preciseVolume.id });

    expect(recording.calls).toStrictEqual([]);

    await cleanup();
  });

  it("disables a running plugin through the runtime", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx);

    await run(recording, { action: "disable", pluginId: preciseVolume.id });

    expect(recording.calls).toStrictEqual([`disable:${preciseVolume.id}`]);

    await cleanup();
  });

  it("refuses to disable a plugin that is not running", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx, { enabled: false });

    await expect(
      run(recording, { action: "disable", pluginId: preciseVolume.id })
    ).rejects.toThrow(/is not enabled/u);
    expect(recording.calls).toStrictEqual([]);

    await cleanup();
  });

  it("refuses an unregistered plugin for every action", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const commands: readonly SettingsCommand[] = [
      { action: "enable", pluginId: "not-a-plugin" },
      { action: "disable", pluginId: "not-a-plugin" },
      {
        action: SET_CONFIG_ACTION,
        path: "step",
        pluginId: "not-a-plugin",
        value: 0.02,
      },
    ];

    for (const command of commands) {
      // oxlint-disable-next-line no-await-in-loop
      await expect(
        run(targetsFor(preciseVolume, ctx), command)
      ).rejects.toThrow(/is not registered/u);
    }
    await cleanup();
  });

  it("writes one config path through the plugin's own context", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);

    expect(ctx.get("step")).toBeUndefined();

    await run(targetsFor(preciseVolume, ctx), {
      action: SET_CONFIG_ACTION,
      path: "step",
      pluginId: preciseVolume.id,
      value: 0.05,
    });

    expect(ctx.get("step")).toBe(0.05);

    await cleanup();
  });

  it("refuses a value the plugin's own schema rejects", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);

    await expect(
      run(targetsFor(preciseVolume, ctx), {
        action: SET_CONFIG_ACTION,
        path: "step",
        pluginId: preciseVolume.id,
        value: 5,
      })
    ).rejects.toThrow(/Invalid config/u);
    expect(ctx.get("step")).toBeUndefined();

    await cleanup();
  });

  it("needs both a path and a value", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx);

    await expect(
      run(recording, {
        action: SET_CONFIG_ACTION,
        pluginId: preciseVolume.id,
        value: 0.02,
      })
    ).rejects.toThrow(/needs \{ path, value \}/u);
    await expect(
      run(recording, {
        action: SET_CONFIG_ACTION,
        path: "step",
        pluginId: preciseVolume.id,
      })
    ).rejects.toThrow(/needs \{ path, value \}/u);
    expect(ctx.get("step")).toBeUndefined();

    await cleanup();
  });

  it("refuses a config path the kit will not follow", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);

    await expect(
      run(targetsFor(preciseVolume, ctx), {
        action: SET_CONFIG_ACTION,
        path: "__proto__.polluted",
        pluginId: preciseVolume.id,
        value: 1,
      })
    ).rejects.toThrow(/Invalid plugin config path/u);

    await cleanup();
  });

  it("refuses a write when the plugin has no active context", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx, { context: false });

    await expect(
      run(recording, {
        action: SET_CONFIG_ACTION,
        path: "step",
        pluginId: preciseVolume.id,
        value: 0.02,
      })
    ).rejects.toThrow(/has no active context/u);

    await cleanup();
  });

  it("resets every settings field to its schema default through ctx.set when running", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    ctx.set("step", 0.05);
    ctx.set("autoOpenPanel", true);
    // Not an editable field: reset must leave remembered state alone.
    ctx.set("volume", 0.3);
    const listener = vi.fn<(...args: unknown[]) => unknown>();
    ctx.onConfigChange(listener);

    await run(targetsFor(preciseVolume, ctx), {
      action: RESET_CONFIG_ACTION,
      pluginId: preciseVolume.id,
    });

    expect(ctx.get("step")).toBe(0.01);
    expect(ctx.get("autoOpenPanel")).toBe(false);
    expect(ctx.get("volume")).toBe(0.3);
    // A live plugin is notified through its own config subscription, so the
    // reset reaches its running component like any other config write.
    expect(listener).toHaveBeenCalledWith();

    await cleanup();
  });

  it("rewrites the stored document when the plugin is off, keeping other stored data", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    ctx.set("step", 0.05);
    ctx.set("autoOpenPanel", true);
    ctx.set("volume", 0.3);
    const recording = targetsFor(preciseVolume, ctx, {
      context: false,
      enabled: false,
    });

    await run(recording, {
      action: RESET_CONFIG_ACTION,
      pluginId: preciseVolume.id,
    });

    expect(ctx.configStore.getPluginConfig(preciseVolume.id)).toStrictEqual({
      autoOpenPanel: false,
      step: 0.01,
      volume: 0.3,
    });
    expect(recording.calls).toStrictEqual([]);

    await cleanup();
  });

  it("refuses to reset a plugin with no config schema", async () => {
    const noConfig: PluginDefinition = {
      id: "no-config",
      name: "No config",
    };
    const { cleanup, ctx } = await createHarness(noConfig);

    await expect(
      run(targetsFor(noConfig, ctx, { enabled: false }), {
        action: RESET_CONFIG_ACTION,
        pluginId: noConfig.id,
      })
    ).rejects.toThrow(/declares no config schema/u);

    await cleanup();
  });

  it("never touches the runtime for a config write", async () => {
    const { cleanup, ctx } = await createHarness(preciseVolume);
    const recording = targetsFor(preciseVolume, ctx);
    const enable = vi.spyOn(recording.targets, "enable");

    await run(recording, {
      action: SET_CONFIG_ACTION,
      path: "step",
      pluginId: preciseVolume.id,
      value: 0.02,
    });

    expect(recording.calls).toStrictEqual([]);
    expect(enable).not.toHaveBeenCalled();

    await cleanup();
  });
});

describe("settings command open-panel", () => {
  it("opens the panel of an enabled plugin that owns one", async () => {
    const opened: string[] = [];
    const panelPlugin: PluginDefinition = {
      ...preciseVolume,
      openPanel: () => {
        opened.push("panel");
      },
    };
    const { cleanup, ctx } = await createHarness(panelPlugin);
    const recording = targetsFor(panelPlugin, ctx);

    await run(recording, { action: "open-panel", pluginId: panelPlugin.id });

    expect(opened).toStrictEqual(["panel"]);

    await cleanup();
  });

  it("refuses a disabled plugin, a plugin with no panel and a plugin with no context", async () => {
    const panelPlugin: PluginDefinition = {
      ...preciseVolume,
      openPanel: () => null,
    };
    const noPanel: PluginDefinition = {
      id: "no-panel",
      name: "No panel",
    };
    const { cleanup, ctx } = await createHarness(panelPlugin);

    await expect(
      run(targetsFor(panelPlugin, ctx, { enabled: false }), {
        action: "open-panel",
        pluginId: panelPlugin.id,
      })
    ).rejects.toThrow("is not enabled");
    await expect(
      run(targetsFor(noPanel, ctx), {
        action: "open-panel",
        pluginId: noPanel.id,
      })
    ).rejects.toThrow("owns no panel");
    await expect(
      run(targetsFor(panelPlugin, ctx, { context: false }), {
        action: "open-panel",
        pluginId: panelPlugin.id,
      })
    ).rejects.toThrow("has no active context");

    await cleanup();
  });

  it("turns a throwing opener into a rejection instead of an untyped throw", async () => {
    const panelPlugin: PluginDefinition = {
      ...preciseVolume,
      openPanel: () => {
        throw new Error("Object has been destroyed");
      },
    };
    const { cleanup, ctx } = await createHarness(panelPlugin);

    await expect(
      run(targetsFor(panelPlugin, ctx), {
        action: "open-panel",
        pluginId: panelPlugin.id,
      })
    ).rejects.toThrow("panel open failed");

    await cleanup();
  });
});
