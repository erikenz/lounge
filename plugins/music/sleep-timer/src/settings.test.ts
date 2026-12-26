import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

import plugin from "./index";
import { PRESET_MINUTES } from "./panel";
import { createTestContext } from "./test-support";
import {
  DEFAULT_MINUTES,
  DEFAULT_MINUTES_PATH,
  MAX_MINUTES,
  MIN_MINUTES,
  readDefaultMinutes,
} from "./timer";

describe("sleep-timer definition", () => {
  it("publishes the contract id and one boolean plus one number field", () => {
    expect(plugin.id).toBe("sleep-timer");
    expect(plugin.name).toBe("Sleep timer");
    expect(describeSettings(plugin)).toStrictEqual({
      fields: [
        {
          key: "autoOpenPanel",
          label: "Open panel automatically on start",
          type: "boolean",
        },
        {
          key: DEFAULT_MINUTES_PATH,
          label: "Default timer length (minutes)",
          max: MAX_MINUTES,
          min: MIN_MINUTES,
          step: 1,
          type: "number",
        },
      ],
    });
  });

  it("defaults the timer length to half an hour and the panel to closed", () => {
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: { autoOpenPanel: false, defaultMinutes: DEFAULT_MINUTES },
      success: true,
    });
  });

  it("refuses a length outside 1..480 in config", () => {
    expect(
      plugin.config?.schema?.safeParse({ defaultMinutes: 0 }).success
    ).toBe(false);
    expect(
      plugin.config?.schema?.safeParse({ defaultMinutes: MAX_MINUTES + 1 })
        .success
    ).toBe(false);
    expect(
      plugin.config?.schema?.safeParse({ defaultMinutes: MIN_MINUTES }).success
    ).toBe(true);
  });

  it("reads a stored length and falls back when the config holds junk", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);

    expect(readDefaultMinutes(ctx)).toBe(DEFAULT_MINUTES);

    ctx.set(DEFAULT_MINUTES_PATH, 45);

    expect(readDefaultMinutes(ctx)).toBe(45);

    // A hand-edited config file bypasses the plugin schema entirely.
    ctx.configStore.setPluginConfig(plugin.id, { defaultMinutes: "junk" });

    expect(readDefaultMinutes(ctx)).toBe(DEFAULT_MINUTES);

    await cleanup();
  });
});

describe("sleep-timer panel", () => {
  it("opens as a small dark panel on the right, with the presets and cancel", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    plugin.openPanel?.(ctx);

    const [overlay] = overlays;

    expect(overlay?.options.width).toBe(280);
    expect(overlay?.options.height).toBe(150);
    expect(overlay?.options.x).toBeGreaterThan(0);

    const html = overlay?.html() ?? "";
    for (const minutes of PRESET_MINUTES) {
      expect(html).toContain(`data-minutes="${minutes}"`);
    }

    expect(html).toContain('id="cancel"');
    expect(html).toContain("Sleep timer");

    await cleanup();
  });

  it("carries the configured default length into the document", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    ctx.set(DEFAULT_MINUTES_PATH, 45);
    plugin.openPanel?.(ctx);

    expect(overlays[0]?.html()).toContain("const IDLE_MS=2700000;");

    await cleanup();
  });

  it("sends its commands on the plugin-command channel under its own id", async () => {
    const { cleanup, ctx, overlays } = await createTestContext(plugin);

    plugin.openPanel?.(ctx);

    const html = overlays[0]?.html() ?? "";

    expect(html).toContain("api.invoke('plugin-command',command)");
    expect(html).toContain('const PLUGIN_ID="sleep-timer";');
    expect(html).toContain("send('start',minutes)");
    expect(html).toContain("send('cancel')");

    await cleanup();
  });

  it("says whether the host can pause, from the seam it was given", async () => {
    const withTransport = await createTestContext(plugin, {
      transport: { send: vi.fn<(...args: unknown[]) => unknown>() },
    });
    const withoutTransport = await createTestContext(plugin);

    plugin.openPanel?.(withTransport.ctx);
    plugin.openPanel?.(withoutTransport.ctx);

    expect(withTransport.overlays[0]?.html()).toContain(
      "Pick a length; playback pauses at zero."
    );
    expect(withoutTransport.overlays[0]?.html()).toContain(
      "This host cannot pause playback."
    );

    await withTransport.cleanup();
    await withoutTransport.cleanup();
  });
});
