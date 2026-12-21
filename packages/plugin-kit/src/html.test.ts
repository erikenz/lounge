import { describe, expect, it } from "vitest";

import { isStringArray } from "./guards";
import { escapeHtml, toJsonScriptLiteral } from "./html";

describe("escapeHtml", () => {
  it("escapes the characters that can end a text node or an attribute", () => {
    expect(escapeHtml(`<img src="x" onerror='boom'>&`)).toBe(
      "&lt;img src=&quot;x&quot; onerror='boom'&gt;&amp;"
    );
  });

  it("leaves ordinary text alone", () => {
    expect(escapeHtml("Boards of Canada — Roygbiv")).toBe(
      "Boards of Canada — Roygbiv"
    );
  });

  it("escapes the ampersand first so entities are not double-encoded", () => {
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
  });
});

describe("toJsonScriptLiteral", () => {
  it("escapes every < so a value cannot close the surrounding script", () => {
    expect(
      toJsonScriptLiteral({ value: "</script><script>alert(1)</script>" })
    ).toBe('{"value":"\\u003c/script>\\u003cscript>alert(1)\\u003c/script>"}');
  });

  it("still round-trips as the same JSON value", () => {
    const value = { text: "a < b && c </script>", count: 2 };

    expect(JSON.parse(toJsonScriptLiteral(value))).toEqual(value);
  });
});

describe("isStringArray", () => {
  it("accepts an array of strings, empty included", () => {
    expect(isStringArray(["a", "b"])).toBe(true);
    expect(isStringArray([])).toBe(true);
  });

  it("rejects everything else", () => {
    expect(isStringArray([1, 2])).toBe(false);
    expect(isStringArray(["a", null])).toBe(false);
    expect(isStringArray("a,b")).toBe(false);
    expect(isStringArray({ 0: "a" })).toBe(false);
    expect(isStringArray(undefined)).toBe(false);
  });
});
