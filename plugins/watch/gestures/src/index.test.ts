import { describe, expect, it } from "vitest";

import plugin, {
  DEFAULT_CONFIG,
  renderGesturesScript,
  renderGesturesTeardownScript,
} from "./index";

describe("gestures", () => {
  it("declares a DOM-injecting plugin whose settings cover every gesture", () => {
    expect(plugin.id).toBe("gestures");
    expect(plugin.name).toBe("Mouse gestures");
    expect(plugin.capabilities).toStrictEqual({ dom: true });
    expect(
      (plugin.settings?.fields ?? []).map((field) => field.key)
    ).toStrictEqual([
      "volume",
      "seek",
      "speed",
      "wheelVolume",
      "volumePer100Px",
      "seekSecondsPer100Px",
      "speedPer100Px",
      "wheelVolumeStep",
    ]);
  });

  it("ships sensible gesture defaults", () => {
    expect(DEFAULT_CONFIG).toMatchObject({
      seek: true,
      speed: true,
      volume: true,
      volumePer100Px: 25,
      wheelVolume: true,
      wheelVolumeStep: 5,
    });
  });

  it("serialises the engine with the configured sensitivity", () => {
    const script = renderGesturesScript({
      ...DEFAULT_CONFIG,
      volumePer100Px: 40,
      wheelVolume: false,
    });

    expect(script).toContain("__loungeGesturesTeardown");
    expect(script).toContain("DRAG_THRESHOLD_PX");
    expect(script).toContain('"volumePer100Px":40');
    expect(script).toContain('"wheelVolume":false');
    expect(script).toContain("lounge-gesture-hud");
  });

  it("teardown calls the registered disposer", () => {
    expect(renderGesturesTeardownScript()).toContain(
      "window.__loungeGesturesTeardown()"
    );
  });
});
