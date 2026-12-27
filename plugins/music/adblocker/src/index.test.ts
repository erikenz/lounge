import type { PluginContextDeps } from "@lounge/plugin-kit";
import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import {
  AD_PATTERNS,
  blockedPatterns,
  GTM_PATTERN,
  TELEMETRY_PATTERN,
} from "./patterns";
import { createTestContext } from "./test-support";

/** A `ctx.requests` fake that records the declared pattern set. */
const createRequestRecorder = (): {
  readonly seam: PluginContextDeps["requests"];
  readonly blocked: () => readonly string[];
  readonly unblocked: () => readonly string[];
} => {
  const declared = new Set<string>();
  const unblocked: string[] = [];
  return {
    blocked: () => [...declared],
    seam: {
      block: (pattern) => {
        declared.add(pattern);
      },
      unblock: (pattern) => {
        declared.delete(pattern);
        unblocked.push(pattern);
      },
    },
    unblocked: () => unblocked,
  };
};

describe("adblocker pattern list", () => {
  it("blocks the ads and nothing on the media path", () => {
    expect(blockedPatterns(false)).toStrictEqual(AD_PATTERNS);

    for (const pattern of AD_PATTERNS) {
      expect(pattern).not.toMatch(/googlevideo|videoplayback/iu);
    }
  });

  it("adds the telemetry pattern only when the switch is on", () => {
    expect(blockedPatterns(false)).not.toContain(TELEMETRY_PATTERN);
    expect(blockedPatterns(true)).toContain(TELEMETRY_PATTERN);
    expect(blockedPatterns(true)).toHaveLength(AD_PATTERNS.length + 1);
  });

  it("blocks Google Tag Manager by default, outside the telemetry switch", () => {
    // The tag container is an external ad/analytics host with zero playback
    // risk, so it belongs to the default list, not to an opt-in.
    expect(AD_PATTERNS).toContain(GTM_PATTERN);
    expect(blockedPatterns(false)).toContain(GTM_PATTERN);
    // And the telemetry toggle does not own it: on, it only adds telemetry.
    expect(blockedPatterns(true)).toHaveLength(AD_PATTERNS.length + 1);
  });
});

describe("adblocker definition", () => {
  it("publishes the contract id and defaults telemetry off", () => {
    expect(plugin.id).toBe("adblocker");
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: { telemetry: false },
      success: true,
    });
  });

  it("describes the telemetry switch to the settings UI and owns no panel", () => {
    expect(describeSettings(plugin)).toStrictEqual({
      fields: [
        {
          key: "telemetry",
          label: "Block YouTube telemetry (not ads)",
          type: "boolean",
        },
      ],
    });
    expect(plugin.openPanel).toBeUndefined();
  });
});

describe("adblocker component", () => {
  it("declares every default pattern and releases exactly those on dispose", async () => {
    const recorder = createRequestRecorder();
    const { cleanup, ctx } = await createTestContext(plugin, {
      requests: recorder.seam,
    });

    const dispose = plugin.component?.(ctx);

    expect(recorder.blocked()).toStrictEqual(AD_PATTERNS);

    if (typeof dispose === "function") {
      dispose();
    }

    expect(recorder.blocked()).toStrictEqual([]);
    expect(recorder.unblocked()).toStrictEqual(AD_PATTERNS);

    await cleanup();
  });

  it("blocks the telemetry pattern when the config asks for it", async () => {
    const recorder = createRequestRecorder();
    const { cleanup, ctx } = await createTestContext(plugin, {
      requests: recorder.seam,
    });

    ctx.set("telemetry", true);
    plugin.component?.(ctx);

    expect(recorder.blocked()).toContain(TELEMETRY_PATTERN);

    await cleanup();
  });

  it("blocks nothing when the host has no request filter", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(plugin.component?.(ctx)).toBeUndefined();

    await cleanup();
  });

  it("treats a hand-edited telemetry value as off", async () => {
    const recorder = createRequestRecorder();
    const { cleanup, ctx } = await createTestContext(plugin, {
      requests: recorder.seam,
    });

    ctx.configStore.setPluginConfig(plugin.id, { telemetry: "yes" });
    plugin.component?.(ctx);

    expect(recorder.blocked()).toStrictEqual(AD_PATTERNS);

    await cleanup();
  });
});
