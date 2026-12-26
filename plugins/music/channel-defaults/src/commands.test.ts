import { describe, expect, it } from "vitest";

import { handlePanelCommand, SET_CHANNEL_DEFAULT_ACTION } from "./commands";
import { readDefaults } from "./defaults";
import plugin from "./index";
import { createTestContext } from "./test-support";

describe("channel-defaults panel commands", () => {
  it("stores the default the panel asked for, through the plugin's own writer", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    handlePanelCommand(ctx, SET_CHANNEL_DEFAULT_ACTION, {
      author: "Quiet",
      volume: 0.25,
    });

    expect(readDefaults(ctx)).toStrictEqual({ Quiet: 0.25 });

    await cleanup();
  });

  it("adds a second channel without dropping the first", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    handlePanelCommand(ctx, SET_CHANNEL_DEFAULT_ACTION, {
      author: "Quiet",
      volume: 0.25,
    });
    handlePanelCommand(ctx, SET_CHANNEL_DEFAULT_ACTION, {
      author: "Loud",
      volume: 0.9,
    });

    expect(readDefaults(ctx)).toStrictEqual({ Loud: 0.9, Quiet: 0.25 });

    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(() => {
      handlePanelCommand(ctx, "clear-defaults", { author: "Quiet" });
    }).toThrow(/unknown action/u);
    expect(readDefaults(ctx)).toStrictEqual({});

    await cleanup();
  });

  it("rejects a value that is not an { author, volume } pair", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    for (const value of [
      null,
      "Quiet",
      0.5,
      {},
      { author: "Quiet" },
      { author: "", volume: 0.5 },
      { author: "Quiet", volume: 2 },
      { author: "Quiet", volume: Number.NaN },
      { author: "Quiet", volume: "0.5" },
    ]) {
      expect(() => {
        handlePanelCommand(ctx, SET_CHANNEL_DEFAULT_ACTION, value);
      }).toThrow(/author|volume/u);
    }

    expect(readDefaults(ctx)).toStrictEqual({});

    await cleanup();
  });
});
