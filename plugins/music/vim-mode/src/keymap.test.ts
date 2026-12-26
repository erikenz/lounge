import { describe, expect, it } from "vitest";

import {
  DEFAULT_KEYMAP,
  hintLabels,
  matchKeySequence,
  resolveKeymap,
  validateKeySequence,
} from "./keymap";

describe(validateKeySequence, () => {
  it("accepts one and two character bindings", () => {
    for (const value of ["j", "G", "gg", "/", "zx"]) {
      expect(validateKeySequence(value), value).toBeUndefined();
    }
  });

  it("rejects everything the engine cannot match", () => {
    for (const value of ["", " ", "j ", "ggg", "Escape", "Ctrl+j"]) {
      expect(validateKeySequence(value), value).toBeDefined();
    }
  });

  it("reserves the digits for the count prefix", () => {
    expect(validateKeySequence("5")).toBeDefined();
    expect(validateKeySequence("5j")).toBeDefined();
  });

  it("reserves ? for the HUD toggle", () => {
    expect(validateKeySequence("?")).toBeDefined();
    expect(validateKeySequence("?x")).toBeDefined();
  });
});

describe(resolveKeymap, () => {
  it("returns the vim defaults with no overrides", () => {
    expect(resolveKeymap({})).toStrictEqual(DEFAULT_KEYMAP);
  });

  it("applies a valid override without touching the other actions", () => {
    const keymap = resolveKeymap({ scrollDown: "n" });

    expect(keymap.scrollDown).toBe("n");
    expect(keymap.scrollUp).toBe(DEFAULT_KEYMAP.scrollUp);
    expect(keymap.top).toBe(DEFAULT_KEYMAP.top);
  });

  it("falls back per action for an illegal stored value", () => {
    const keymap = resolveKeymap({ scrollDown: "123", hints: "?" });

    expect(keymap.scrollDown).toBe(DEFAULT_KEYMAP.scrollDown);
    expect(keymap.hints).toBe(DEFAULT_KEYMAP.hints);
  });
});

describe(matchKeySequence, () => {
  it("resolves a complete sequence to its action", () => {
    expect(matchKeySequence(DEFAULT_KEYMAP, "j")).toStrictEqual({
      action: "scrollDown",
      kind: "action",
    });
    expect(matchKeySequence(DEFAULT_KEYMAP, "gg")).toStrictEqual({
      action: "top",
      kind: "action",
    });
  });

  it("reports a strict prefix while a longer sequence can still complete", () => {
    expect(matchKeySequence(DEFAULT_KEYMAP, "g")).toStrictEqual({
      kind: "prefix",
    });
  });

  it("reports none for a buffer no sequence can complete", () => {
    expect(matchKeySequence(DEFAULT_KEYMAP, "x")).toStrictEqual({
      kind: "none",
    });
    expect(matchKeySequence(DEFAULT_KEYMAP, "gx")).toStrictEqual({
      kind: "none",
    });
  });
});

describe(hintLabels, () => {
  it("uses one keystroke per label while the alphabet lasts", () => {
    const labels = hintLabels(3);

    expect(labels).toStrictEqual(["a", "s", "d"]);
  });

  it("switches to two characters once there are more targets than letters", () => {
    const labels = hintLabels(60);

    expect(labels).toHaveLength(60);

    for (const label of labels) {
      expect(label).toMatch(/^[a-z]{2}$/u);
    }
  });

  it("never emits a label that is a prefix of another", () => {
    // Mixed lengths would let a one-character label shadow the two-character
    // label that starts with it: the engine resolves an exact match first.
    const labels = hintLabels(27);

    expect(new Set(labels.map((label) => label.length)).size).toBe(1);
  });

  it("returns one unique label per target, without doubled letters", () => {
    const labels = hintLabels(60);

    expect(new Set(labels).size).toBe(60);

    for (const label of labels) {
      expect(label[0]).not.toBe(label[1]);
    }
  });

  it("scatters consecutive labels so neighbours differ in their first key", () => {
    const labels = hintLabels(60);

    expect(labels[0]).toBe("sa");
    expect(labels[1]).toBe("da");
    expect(labels[0]?.[0]).not.toBe(labels[1]?.[0]);
  });

  it("returns nothing for no targets", () => {
    expect(hintLabels(0)).toStrictEqual([]);
  });
});
