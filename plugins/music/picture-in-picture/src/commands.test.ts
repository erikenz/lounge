import { Script } from "node:vm";

import type { PluginContextDeps } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

import { ENTER_PIP_ACTION, handlePanelCommand } from "./commands";
import plugin, { OPEN_PANEL_ACTION } from "./index";
import {
  renderPictureInPictureScript,
  renderPictureInPictureTeardownScript,
} from "./script";
import { createTestContext } from "./test-support";

const playbackSeam = (
  overrides: Partial<NonNullable<PluginContextDeps["playback"]>> = {}
): NonNullable<PluginContextDeps["playback"]> => ({
  enterPip: vi.fn<(...args: unknown[]) => unknown>(),
  setSpeed: vi.fn<(...args: unknown[]) => unknown>(),
  ...overrides,
});

describe("picture-in-picture definition", () => {
  it("publishes the contract id, injects a button and keeps the panel as fallback", () => {
    expect(plugin.id).toBe("picture-in-picture");
    expect(plugin.name.length).toBeGreaterThan(0);
    expect(plugin.capabilities).toStrictEqual({ dom: true });
    expect(plugin.component).toBeTypeOf("function");
    expect(plugin.settings?.fields).toStrictEqual([]);
    expect(plugin.config?.schema?.safeParse({}).data).toStrictEqual({});
    expect(plugin.openPanel).toBeTypeOf("function");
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
  it("injects the in-page button and tears it down", async () => {
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playbackSeam(),
    });
    const injects: string[] = [];
    const withInject: typeof ctx = {
      ...ctx,
      inject: {
        page: (script: string) => {
          injects.push(script);
          return Promise.resolve();
        },
      },
    };

    const dispose = plugin.component?.(withInject);

    expect(injects).toHaveLength(1);
    expect(injects[0]).toContain("lounge-pip-button");

    if (typeof dispose === "function") {
      dispose();
    }

    expect(injects.at(-1)).toContain("__loungePictureInPicture");

    await cleanup();
  });

  it("renders an enabled button when the seam exists and the panel is opened on demand", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: playbackSeam(),
    });

    plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);
    plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);

    const html = overlays[0]?.html() ?? "";

    expect(overlays).toHaveLength(1);
    expect(html).toContain("Picture in picture");
    expect(html).toContain('action:"enter-pip"');
    expect(html).not.toContain('button id="pip" disabled');

    await cleanup();
  });

  it("disables the panel button and says why when there is no seam", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    plugin.handlePanelCommand?.(ctx, OPEN_PANEL_ACTION, undefined);

    const html = overlays[0]?.html() ?? "";

    expect(html).toContain("disabled");
    expect(html).toContain("no playback seam");

    await cleanup();
  });
});

describe("picture-in-picture script", () => {
  it("renders parseable button and teardown scripts", () => {
    for (const script of [
      renderPictureInPictureScript(),
      renderPictureInPictureTeardownScript(),
    ]) {
      expect(() => new Script(script)).not.toThrow();
    }

    const script = renderPictureInPictureScript();

    expect(script).toContain("lounge-pip-button");
    expect(script).toContain("stopPropagation");
    expect(script).toContain("ytmusic-player-bar yt-icon-button.volume");
    expect(script).toContain("insertBefore(button, volumeIcon)");
  });
});
