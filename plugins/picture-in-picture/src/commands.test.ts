import type { PluginContextDeps } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

import { ENTER_PIP_ACTION, handlePanelCommand } from "./commands";
import plugin from "./index";
import { createTestContext } from "./test-support";

const playbackSeam = (
  overrides: Partial<NonNullable<PluginContextDeps["playback"]>> = {}
): NonNullable<PluginContextDeps["playback"]> => ({
  enterPip: vi.fn(),
  setSpeed: vi.fn(),
  ...overrides,
});

describe("picture-in-picture definition", () => {
  it("publishes the contract id, a panel and no component work", () => {
    expect(plugin.id).toBe("picture-in-picture");
    expect(plugin.name.length).toBeGreaterThan(0);
    expect(plugin.component).toBeUndefined();
    expect(plugin.settings).toBeUndefined();
  });
});

describe("picture-in-picture panel commands", () => {
  it("asks the playback seam for picture-in-picture", async () => {
    const enterPip = vi.fn();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playbackSeam({ enterPip }),
    });

    handlePanelCommand(ctx, ENTER_PIP_ACTION, undefined);

    expect(enterPip).toHaveBeenCalledTimes(1);

    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const enterPip = vi.fn();
    const { cleanup, ctx } = await createTestContext(plugin, {
      playback: playbackSeam({ enterPip }),
    });

    expect(() => handlePanelCommand(ctx, "exit-pip", undefined)).toThrow(
      /unknown action/u
    );
    expect(enterPip).not.toHaveBeenCalled();

    await cleanup();
  });

  it("rejects the command when the host has no playback seam", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(() => handlePanelCommand(ctx, ENTER_PIP_ACTION, undefined)).toThrow(
      /no playback seam/u
    );

    await cleanup();
  });
});

describe("picture-in-picture panel", () => {
  it("renders an enabled button when the seam exists", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin, {
      playback: playbackSeam(),
    });

    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";
    expect(html).toContain("Picture in picture");
    expect(html).toContain('action:"enter-pip"');
    expect(html).not.toContain('button id="pip" disabled');

    await cleanup();
  });

  it("disables the button and says why when there is no seam", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    await plugin.overlay?.(ctx);

    const html = overlays[0]?.html() ?? "";
    expect(html).toContain("disabled");
    expect(html).toContain("no playback seam");

    await cleanup();
  });
});
