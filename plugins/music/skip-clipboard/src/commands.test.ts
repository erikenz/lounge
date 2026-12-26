import { describe, expect, it } from "vitest";

import { handlePanelCommand, RECORD_SKIP_ACTION } from "./commands";
import plugin from "./index";
import { readSkipList } from "./skip-list";
import { createTestContext } from "./test-support";

describe("skip-clipboard panel commands", () => {
  it("records the video id the panel sent, through the plugin's own writer", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    handlePanelCommand(ctx, RECORD_SKIP_ACTION, "vid-one");

    expect(readSkipList(ctx)).toStrictEqual(["vid-one"]);

    await cleanup();
  });

  it("keeps one entry per track when the button is pressed twice", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    handlePanelCommand(ctx, RECORD_SKIP_ACTION, "vid-one");
    handlePanelCommand(ctx, RECORD_SKIP_ACTION, "vid-one");

    expect(readSkipList(ctx)).toStrictEqual(["vid-one"]);

    await cleanup();
  });

  it("rejects an action it does not implement", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(() => {
      handlePanelCommand(ctx, "clear-skips", "vid-one");
    }).toThrow(/unknown action/u);
    expect(readSkipList(ctx)).toStrictEqual([]);

    await cleanup();
  });

  it("rejects anything that is not a video id", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    for (const value of ["", "   ", 42, null, undefined, { id: "vid-one" }]) {
      expect(() => {
        handlePanelCommand(ctx, RECORD_SKIP_ACTION, value);
      }).toThrow(/must be a video id/u);
    }

    expect(readSkipList(ctx)).toStrictEqual([]);

    await cleanup();
  });
});
