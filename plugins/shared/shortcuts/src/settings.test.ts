import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_NEXT,
  DEFAULT_PLAY_PAUSE,
  DEFAULT_PREVIOUS,
  readBindings,
} from "./bindings";
import plugin from "./index";
import { createTestContext } from "./test-support";

describe("shortcuts definition", () => {
  it("publishes the contract id and defaults every binding to the platform media key", () => {
    expect(plugin.id).toBe("shortcuts");
    expect(plugin.name.length).toBeGreaterThan(0);
    expect(describeSettings(plugin)).toStrictEqual({
      fields: [
        { key: "playPause", label: "Play/Pause key", type: "string" },
        { key: "next", label: "Next track key", type: "string" },
        { key: "previous", label: "Previous track key", type: "string" },
        {
          key: "autoOpenPanel",
          label: "Open control panel automatically",
          type: "boolean",
        },
      ],
    });
  });

  it("defaults every binding to the platform media key and the panel closed", () => {
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: {
        autoOpenPanel: false,
        next: DEFAULT_NEXT,
        playPause: DEFAULT_PLAY_PAUSE,
        previous: DEFAULT_PREVIOUS,
      },
      success: true,
    });
  });

  it("refuses an empty accelerator", () => {
    expect(plugin.config?.schema?.safeParse({ next: "" }).success).toBe(false);
  });
});

describe("shortcut bindings", () => {
  it("reads the configured accelerators", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    ctx.set("playPause", "CommandOrControl+Alt+P");

    expect(readBindings(ctx)).toStrictEqual({
      next: DEFAULT_NEXT,
      playPause: "CommandOrControl+Alt+P",
      previous: DEFAULT_PREVIOUS,
    });

    await cleanup();
  });

  it("falls back to the defaults when the config holds junk", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    // A hand-edited config file bypasses the plugin schema entirely.
    ctx.configStore.setPluginConfig(plugin.id, {
      next: 42,
      playPause: "   ",
      previous: null,
    });

    expect(readBindings(ctx)).toStrictEqual({
      next: DEFAULT_NEXT,
      playPause: DEFAULT_PLAY_PAUSE,
      previous: DEFAULT_PREVIOUS,
    });

    await cleanup();
  });
});
