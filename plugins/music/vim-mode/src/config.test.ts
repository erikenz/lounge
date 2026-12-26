import type { UntrustedRecord } from "@lounge/core";
import { describe, expect, it } from "vitest";

import {
  configSchema,
  DEFAULT_HINT_ACTION,
  hintActionPath,
  keymapPath,
  readConfig,
} from "./config";
import { DEFAULT_KEYMAP, VIM_ACTIONS } from "./keymap";

/** A `ctx.get` stand-in over one flat path map. */
const reader = (values: Readonly<UntrustedRecord>) => ({
  get: (path: string): unknown => values[path],
});

// oxlint-disable-next-line vitest/prefer-describe-function-title -- `configSchema` is not a function; the rule's fix would pass a non-function as the description title.
describe("configSchema", () => {
  it("fills every action with its default when nothing is stored", () => {
    const parsed = configSchema.parse({ keymap: {} });

    expect(parsed.keymap).toStrictEqual(DEFAULT_KEYMAP);
  });

  it("defaults the hint action to focus, which asks nothing of the page", () => {
    expect(configSchema.parse({ keymap: {} }).hintAction).toBe("focus");
  });

  it("keeps a legal hint action and refuses anything else", () => {
    expect(
      configSchema.parse({ hintAction: "click", keymap: {} }).hintAction
    ).toBe("click");
    expect(
      configSchema.safeParse({ hintAction: "hover", keymap: {} }).success
    ).toBe(false);
    expect(
      configSchema.safeParse({ hintAction: true, keymap: {} }).success
    ).toBe(false);
  });

  it("keeps a stored binding and defaults the rest", () => {
    const parsed = configSchema.parse({ keymap: { scrollDown: "n" } });

    expect(parsed.keymap.scrollDown).toBe("n");
    expect(parsed.keymap.scrollUp).toBe(DEFAULT_KEYMAP.scrollUp);
  });

  it("rejects a binding the engine cannot match", () => {
    for (const keymap of [{ hints: "ggg" }, { top: "5" }, { hints: "?x" }]) {
      expect(configSchema.safeParse({ keymap }).success).toBe(false);
    }
  });
});

describe(keymapPath, () => {
  it("names every action under keymap", () => {
    for (const action of VIM_ACTIONS) {
      expect(keymapPath(action)).toBe(`keymap.${action}`);
    }
  });

  it("keeps the hint action at the top level", () => {
    expect(hintActionPath).toBe("hintAction");
  });
});

describe(readConfig, () => {
  it("returns the defaults for an empty config", () => {
    const config = readConfig(reader({}));

    expect(config.keymap).toStrictEqual(DEFAULT_KEYMAP);
    expect(config.hintAction).toBe(DEFAULT_HINT_ACTION);
  });

  it("reads a stored hint action", () => {
    expect(readConfig(reader({ hintAction: "click" })).hintAction).toBe(
      "click"
    );
  });

  it("falls back to focus for a stored hint action it cannot use", () => {
    expect(readConfig(reader({ hintAction: "double-click" })).hintAction).toBe(
      DEFAULT_HINT_ACTION
    );
    expect(readConfig(reader({ hintAction: 1 })).hintAction).toBe(
      DEFAULT_HINT_ACTION
    );
  });

  it("reads a stored binding", () => {
    const config = readConfig(reader({ "keymap.hints": "e" }));

    expect(config.keymap.hints).toBe("e");
    expect(config.keymap.scrollDown).toBe(DEFAULT_KEYMAP.scrollDown);
  });

  it("falls back to the default for a stored value the schema would reject", () => {
    const config = readConfig(
      reader({ "keymap.hints": "", "keymap.scrollDown": 42 })
    );

    expect(config.keymap.hints).toBe(DEFAULT_KEYMAP.hints);
    expect(config.keymap.scrollDown).toBe(DEFAULT_KEYMAP.scrollDown);
  });
});
