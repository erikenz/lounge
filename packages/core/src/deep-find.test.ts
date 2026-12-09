import { describe, expect, it } from "vitest";

import { deepFind, deepFindAll, deepFindRecord } from "./deep-find";
import type { JsonValue } from "./json";

describe("deepFindAll", () => {
  it("finds a key nested in objects and arrays at any depth", () => {
    const payload = {
      a: { target: "first" },
      b: [{ c: { target: "second" } }, { d: [{ target: "third" }] }],
    };

    expect(deepFindAll(payload, "target")).toEqual([
      "first",
      "second",
      "third",
    ]);
  });

  it("finds duplicate keys at different depths and keeps document order", () => {
    const payload = {
      target: "top",
      nested: { target: "middle", deeper: [{ target: "bottom" }] },
      sibling: { other: [{ target: "sibling" }] },
    };

    expect(deepFindAll(payload, "target")).toEqual([
      "top",
      "middle",
      "bottom",
      "sibling",
    ]);
  });

  it("returns an empty array when the key is absent", () => {
    expect(deepFindAll({ a: 1, b: [{ c: 2 }] }, "nope")).toEqual([]);
  });

  it("never matches substrings of keys or string values", () => {
    const payload = { targetKey: 1, value: "target" };

    expect(deepFindAll(payload, "target")).toEqual([]);
  });

  it("supports a predicate matcher", () => {
    const payload = {
      playlistPanelVideoRenderer: 1,
      other: { playlistPanelX: 2 },
    };

    expect(
      deepFindAll(payload, (key) => key.startsWith("playlistPanel"))
    ).toEqual([1, 2]);
  });

  it("tolerates primitives, null and empty containers", () => {
    expect(deepFindAll(null, "target")).toEqual([]);
    expect(deepFindAll("target", "target")).toEqual([]);
    expect(deepFindAll([], "target")).toEqual([]);
    expect(deepFindAll({}, "target")).toEqual([]);
  });

  it("ignores matches deeper than the recursion guard", () => {
    let payload: JsonValue = { target: "reachable" };
    for (let index = 0; index < 200; index += 1) {
      payload = { nested: payload };
    }

    expect(deepFindAll(payload, "target")).toEqual([]);
  });
});

describe("deepFind", () => {
  it("returns only the first match", () => {
    expect(deepFind({ a: { target: 1 }, b: { target: 2 } }, "target")).toBe(1);
  });

  it("returns undefined when nothing matches", () => {
    expect(deepFind({ a: 1 }, "target")).toBeUndefined();
  });
});

describe("deepFindRecord", () => {
  it("skips non-object matches and returns the first object", () => {
    const payload = {
      a: { target: "string" },
      b: { target: { videoId: "x" } },
    };

    expect(deepFindRecord(payload, "target")).toEqual({ videoId: "x" });
  });

  it("returns null when only non-object matches exist", () => {
    expect(deepFindRecord({ target: [1, 2] }, "target")).toBeNull();
  });
});
