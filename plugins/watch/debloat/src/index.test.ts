import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describe, expect, it } from "vitest";

import plugin, {
  DEFAULT_CONFIG,
  renderDebloatScript,
  renderDebloatTeardownScript,
} from "./index";

describe("debloat", () => {
  it("declares a DOM-injecting plugin with the Shorts switch", () => {
    expect(plugin.id).toBe("debloat");
    expect(plugin.name).toBe("Debloat");
    expect(plugin.capabilities).toStrictEqual({ dom: true });
    expect(
      (plugin.settings?.fields ?? []).map((field) => field.key)
    ).toStrictEqual(["hideShortsShelf"]);
    expect(DEFAULT_CONFIG).toStrictEqual({ hideShortsShelf: true });
  });

  it("serialises the shelf selector and configured action", () => {
    const script = renderDebloatScript({ hideShortsShelf: false });

    expect(script).toContain("__loungeDebloatTeardown");
    expect(script).toContain("SHORTS_SHELF_SELECTOR");
    expect(script).toContain('"hideShortsShelf":false');
    expect(script).toContain(YOUTUBE_SELECTORS.watch.shortsShelfSelector);
    expect(script).toContain("lounge-db-hidden");
  });

  it("teardown calls the registered disposer", () => {
    expect(renderDebloatTeardownScript()).toContain(
      "window.__loungeDebloatTeardown()"
    );
  });
});
