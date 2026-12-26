import { createLoungeStore } from "@lounge/core";
import { afterEach, describe, expect, it } from "vitest";

import { createPluginContext } from "./context";
import { createOverlayService } from "./overlay";
import { looseSchema } from "./test-support/loose-schema";
import { createTempConfigStore } from "./test-support/temp-store";
import type { TempConfigStore } from "./test-support/temp-store";
import {
  clampLevel,
  readStep,
  readVolume,
  roundLevel,
  VOLUME_EPSILON,
  writeVolume,
} from "./volume";

const stores: TempConfigStore[] = [];

const setup = async () => {
  const temp = await createTempConfigStore();
  stores.push(temp);
  return {
    ctx: createPluginContext(
      {
        config: { schema: looseSchema },
        id: "volume-plugin",
        name: "Volume plugin",
      },
      {
        configStore: temp.store,
        overlays: createOverlayService(() => {
          throw new Error("this plugin opens no overlay");
        }),
        stateStore: createLoungeStore(),
      }
    ),
  };
};

describe("volume", () => {
  afterEach(async () => {
    await Promise.all(stores.map((temp) => temp.cleanup()));
    stores.length = 0;
  });

  describe(clampLevel, () => {
    it("keeps levels inside 0..1", () => {
      expect(clampLevel(0.25)).toBe(0.25);
      expect(clampLevel(1.4)).toBe(1);
      expect(clampLevel(-3)).toBe(0);
    });

    it("treats unusable numbers as silence", () => {
      expect(clampLevel(Number.NaN)).toBe(0);
      expect(clampLevel(Number.POSITIVE_INFINITY)).toBe(0);
    });
  });

  describe(roundLevel, () => {
    it("rounds to the two decimals a panel can display", () => {
      expect(roundLevel(0.1234)).toBe(0.12);
      expect(roundLevel(0.6789)).toBe(0.68);
    });

    it("clamps before rounding", () => {
      expect(roundLevel(2)).toBe(1);
    });
  });

  describe("readVolume / writeVolume", () => {
    it("reads the live level the core reports", async () => {
      const { ctx } = await setup();

      expect(readVolume(ctx)).toBe(1);

      writeVolume(ctx, 0.4);

      expect(readVolume(ctx)).toBe(0.4);
    });

    it("clamps what it writes and replaces the playback slice", async () => {
      const { ctx } = await setup();
      writeVolume(ctx, 0.4);
      const before = ctx.stateStore.get().playback;

      expect(writeVolume(ctx, 1.8)).toBe(1);

      const { playback } = ctx.stateStore.get();

      expect(playback.volume).toBe(1);
      // Replaced, never mutated: the app can diff by reference.
      expect(playback).not.toBe(before);
      expect(before.volume).toBe(0.4);
    });
  });

  describe(readStep, () => {
    it("reads the configured step", async () => {
      const { ctx } = await setup();
      ctx.set("step", 0.2);

      expect(readStep(ctx, 0.01)).toBe(0.2);
    });

    it("falls back to the caller's default when config holds nothing usable", async () => {
      const { ctx } = await setup();

      expect(readStep(ctx, 0.05)).toBe(0.05);

      ctx.set("step", 0);

      expect(readStep(ctx, 0.05)).toBe(0.05);

      ctx.set("step", -1);

      expect(readStep(ctx, 0.05)).toBe(0.05);
    });

    it("never returns a step above 1", async () => {
      const { ctx } = await setup();
      ctx.set("step", 5);

      expect(readStep(ctx, 0.05)).toBe(1);
    });
  });

  // oxlint-disable-next-line vitest/prefer-describe-function-title -- `VOLUME_EPSILON` is not a function; the rule's fix would pass a non-function as the description title.
  describe("VOLUME_EPSILON", () => {
    it("is smaller than a percent, so a slider echo counts as one level", () => {
      expect(VOLUME_EPSILON).toBe(0.001);
      expect(roundLevel(0.5 + VOLUME_EPSILON / 2)).toBe(0.5);
    });
  });
});
