import { describe, expect, it } from "vitest";

import { settingsShortcutAction } from "./settings-shortcut";

type ShortcutInput = Parameters<typeof settingsShortcutAction>[0];

const key = (overrides: Partial<ShortcutInput> = {}): ShortcutInput => ({
  control: false,
  key: ",",
  meta: false,
  type: "keyDown",
  ...overrides,
});

describe("settingsShortcutAction", () => {
  it("opens and prevents the canonical keyDown path", () => {
    expect(settingsShortcutAction(key({ control: true }), false)).toBe(
      "open-prevented"
    );
  });

  it("uses Cmd on macOS and Ctrl elsewhere", () => {
    // On macOS the decision reads Cmd only; a Ctrl+Cmd combo still opens.
    expect(
      settingsShortcutAction(key({ control: true, meta: true }), true)
    ).toBe("open-prevented");
    expect(settingsShortcutAction(key({ meta: true }), true)).toBe(
      "open-prevented"
    );
    expect(settingsShortcutAction(key(), true)).toBe("ignore");
  });

  it("opens on keyUp, the only half Wayland delivers", () => {
    expect(
      settingsShortcutAction(key({ control: true, type: "keyUp" }), false)
    ).toBe("open");
    expect(
      settingsShortcutAction(key({ meta: true, type: "keyUp" }), true)
    ).toBe("open");
  });

  it("ignores other event types and keys", () => {
    expect(settingsShortcutAction(key({ type: "rawKeyDown" }), false)).toBe(
      "ignore"
    );
    expect(settingsShortcutAction(key({ key: "/" }), false)).toBe("ignore");
    expect(settingsShortcutAction(key({ key: "Comma" }), false)).toBe("ignore");
  });

  it("ignores a modifier-less comma", () => {
    // YouTube also reacts to plain keys; a comma without the modifier must
    // never open settings.
    expect(settingsShortcutAction(key(), false)).toBe("ignore");
  });
});
