import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import {
  MAX_CAPACITY,
  MIN_CAPACITY,
  readCapacity,
  readSkipList,
  recordSkip,
  SKIP_LIST_CAPACITY,
} from "./skip-list";
import { createTestContext } from "./test-support";

describe("skip-clipboard settings", () => {
  it("describes the skip list size limit and the auto-open switch to the settings UI", () => {
    expect(describeSettings(plugin)).toStrictEqual({
      fields: [
        {
          key: "cap",
          label: "Skip list size limit",
          max: MAX_CAPACITY,
          min: MIN_CAPACITY,
          step: 1,
          type: "number",
        },
        {
          key: "autoOpenPanel",
          label: "Open control panel automatically",
          type: "boolean",
        },
      ],
    });
  });

  it("defaults the cap to the historical 200 and the panel to closed", () => {
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: { autoOpenPanel: false, cap: SKIP_LIST_CAPACITY, skipped: [] },
      success: true,
    });
  });

  it("rejects caps outside the descriptor range", () => {
    const schema = plugin.config?.schema;

    expect(schema?.safeParse({ cap: MIN_CAPACITY }).success).toBe(true);
    expect(schema?.safeParse({ cap: MAX_CAPACITY }).success).toBe(true);
    expect(schema?.safeParse({ cap: 0 }).success).toBe(false);
    expect(schema?.safeParse({ cap: MAX_CAPACITY + 1 }).success).toBe(false);
    expect(schema?.safeParse({ cap: MIN_CAPACITY + 0.5 }).success).toBe(false);
  });
});

describe("skip list capacity", () => {
  it("caps the list at the configured size", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    ctx.set("cap", 3);
    for (let index = 0; index < 6; index += 1) {
      recordSkip(ctx, `id${index}`);
    }

    expect(readSkipList(ctx)).toStrictEqual(["id3", "id4", "id5"]);

    await cleanup();
  });

  it("falls back to the default when the config holds junk", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(readCapacity(ctx)).toBe(SKIP_LIST_CAPACITY);

    // A hand-edited config file bypasses the plugin schema entirely.
    ctx.configStore.setPluginConfig(plugin.id, { cap: "many", skipped: [] });

    expect(readCapacity(ctx)).toBe(SKIP_LIST_CAPACITY);

    ctx.configStore.setPluginConfig(plugin.id, { cap: 0, skipped: [] });

    expect(readCapacity(ctx)).toBe(MIN_CAPACITY);

    await cleanup();
  });

  it("keeps a hand-edited cap inside the supported range", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    ctx.configStore.setPluginConfig(plugin.id, {
      cap: MAX_CAPACITY + 500,
      skipped: [],
    });

    expect(readCapacity(ctx)).toBe(MAX_CAPACITY);

    await cleanup();
  });
});
