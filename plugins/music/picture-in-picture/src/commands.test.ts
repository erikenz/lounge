import type { PluginContextDeps } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

import { ENTER_PIP_ACTION, handlePanelCommand } from "./commands";
import plugin, { OPEN_PANEL_ACTION } from "./index";
import { createTestContext } from "./test-support";

const playbackSeam = (
  overrides: Partial<NonNullable<PluginContextDeps["playback"]>> = {}
): NonNullable<PluginContextDeps["playback"]> => ({
  enterPip: vi.fn<(...args: unknown[]) => unknown>(),
  setSpeed: vi.fn<(...args: unknown[]) => unknown>(),
  ...overrides,
});

describe("picture-in-picture definition", () => {
  it("publishes the contract id, a panel, no component work and the auto-open switch", () => {
    expect(plugin.id).toBe("picture-in-picture");
    expect(plugin.name.length).toBeGreaterThan(0);
    expect(plugin.component).toBeUndefined();
    expect(plugin.settings?.fields.map((field) => field.key)).toStrictEqual([
      "autoOpenPanel",
    ]);
    expect(plugin.config?.schema?.safeParse({}).data).toStrictEqual({
      autoOpenPanel: false,
    });
  });
});

describe("picture-in-picture panel commands", () => {
  it("asks the playback seam for picture-in-picture", async () => {
    const enterPip = vi.fn<(...args: unknown[]) => unknown>();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playbackSeam({ enterPip }),
    });

    handlePanelCommand(ctx, ENTER_PIP_ACTION, undefined);

    expect(enterPip).toHaveBeenCalledOnce();

    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const enterPip = vi.fn<(...args: unknown[]) => unknown>();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playbackSeam({ enterPip }),
    });

    expect(() => {
      handlePanelCommand(ctx, "exit-pip", undefined);
    }).toThrow(/unknown action/u);
    expect(enterPip).not.toHaveBeenCalled();

    await cleanup();
  });

  it("rejects the command when the host has no playback seam", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(() => {
      handlePanelCommand(ctx, ENTER_PIP_ACTION, undefined);
    }).toThrow(/no playback seam/u);

    await cleanup();
  });
});

describe("picture-in-picture panel", () => {
  it("stays closed at startup by default", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: playbackSeam(),
    });

    await plugin.overlay?.(ctx);

    expect(overlays).toHaveLength(0);

    await cleanup();
  });

  it("renders an enabled button when the seam exists and the panel is armed", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: playbackSeam(),
    });

    ctx.set("autoOpenPanel", true);
    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";

    expect(html).toContain("Picture in picture");
    expect(html).toContain('action:"enter-pip"');
    expect(html).not.toContain('button id="pip" disabled');

    await cleanup();
  });

  it("disables the button and says why when there is no seam", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    ctx.set("autoOpenPanel", true);
    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";

    expect(html).toContain("disabled");
    expect(html).toContain("no playback seam");

    await cleanup();
  });

  it("opens on demand and ignores a second request", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: playbackSeam(),
    });

    // Reached the way the app reaches it: off the plugin's own definition.
    expect(() => {
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
      plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
    }).not.toThrow();
    expect(overlays).toHaveLength(1);

    await cleanup();
  });
});
