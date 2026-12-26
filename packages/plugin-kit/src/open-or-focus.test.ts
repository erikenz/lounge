import { createLoungeStore } from "@lounge/core";
import { afterEach, describe, expect, it } from "vitest";

import { createPluginContext } from "./context";
import { createOverlayService, openOrFocus } from "./overlay";
import type { OverlayOptions } from "./overlay";
import { createFakeOverlayFactory } from "./test-support/fake-overlay";
import { createTempConfigStore } from "./test-support/temp-store";
import type { TempConfigStore } from "./test-support/temp-store";

const options: OverlayOptions = { height: 120, width: 280 };

const stores: TempConfigStore[] = [];

const setup = async () => {
  const temp = await createTempConfigStore();
  stores.push(temp);
  const fake = createFakeOverlayFactory();
  const ctx = createPluginContext(
    { id: "panel-plugin", name: "Panel plugin" },
    {
      configStore: temp.store,
      overlays: createOverlayService(fake.factory),
      stateStore: createLoungeStore(),
    }
  );
  return { ctx, fake, temp };
};

describe("open or focus", () => {
  afterEach(async () => {
    await Promise.all(stores.map((temp) => temp.cleanup()));
    stores.length = 0;
  });

  describe(openOrFocus, () => {
    it("opens the overlay and hands back its handle", async () => {
      const { ctx, fake } = await setup();

      const handle = openOrFocus(ctx, "panel", options);

      expect(handle?.name).toBe("panel");
      expect(fake.windows()).toHaveLength(1);
    });

    it("swallows a second request instead of throwing out of the panel", async () => {
      const { ctx, fake } = await setup();
      openOrFocus(ctx, "panel", options);

      expect(openOrFocus(ctx, "panel", options)).toBeUndefined();
      expect(fake.windows()).toHaveLength(1);
    });

    it("opens again once the window is gone", async () => {
      const { ctx, fake } = await setup();
      openOrFocus(ctx, "panel", options)?.close();

      expect(openOrFocus(ctx, "panel", options)).toBeDefined();
      expect(fake.windows()).toHaveLength(2);
    });

    it("lets every other overlay failure through", async () => {
      const temp = await createTempConfigStore();
      stores.push(temp);
      const ctx = createPluginContext(
        { id: "panel-plugin", name: "Panel plugin" },
        {
          configStore: temp.store,
          overlays: createOverlayService(() => {
            throw new Error("no window for you");
          }),
          stateStore: createLoungeStore(),
        }
      );

      expect(() => openOrFocus(ctx, "panel", options)).toThrow(
        "no window for you"
      );
    });
  });
});
