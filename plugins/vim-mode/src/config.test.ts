import { describe, expect, it } from "vitest";

import { configSchema, keymapPath, readConfig } from "./config";
import { DEFAULT_KEYMAP, VIM_ACTIONS } from "./keymap";

/** A `ctx.get` stand-in over one flat path map. */
const reader = (values: Readonly<Record<string, unknown>>) => ({
  get: <T = unknown>(path: string): T | undefined =>
    values[path] as T | undefined,
});

describe("configSchema", () => {
  it("fills every action with its default when nothing is stored", () => {
    const parsed = configSchema.parse({ keymap: {} });

    expect(parsed.keymap).toEqual(DEFAULT_KEYMAP);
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

describe("keymapPath", () => {
  it("names every action under keymap", () => {
    for (const action of VIM_ACTIONS) {
      expect(keymapPath(action)).toBe(`keymap.${action}`);
    }
  });
});

describe("readConfig", () => {
  it("returns the defaults for an empty config", () => {
    expect(readConfig(reader({})).keymap).toEqual(DEFAULT_KEYMAP);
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
