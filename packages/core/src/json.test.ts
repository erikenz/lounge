import { describe, expect, it } from "vitest";

import { normalizeUrl, parseClockDuration, readNumber } from "./json";

describe("readNumber", () => {
  it("reads numbers and numeric strings", () => {
    expect(readNumber({ value: 12 }, "value")).toBe(12);
    expect(readNumber({ value: "12.5" }, "value")).toBe(12.5);
    expect(readNumber({ value: " 12 " }, "value")).toBe(12);
  });

  it("treats a blank string as missing instead of zero", () => {
    // `Number("")` is `0`, which would invent a duration nobody reported.
    expect(readNumber({ value: "" }, "value")).toBeNull();
    expect(readNumber({ value: "   " }, "value")).toBeNull();
  });

  it("returns null for junk, non-finite and non-string values", () => {
    expect(readNumber({ value: "abc" }, "value")).toBeNull();
    expect(readNumber({ value: Number.NaN }, "value")).toBeNull();
    expect(readNumber({ value: Number.POSITIVE_INFINITY }, "value")).toBeNull();
    expect(readNumber({ value: null }, "value")).toBeNull();
    expect(readNumber({ value: true }, "value")).toBeNull();
    expect(readNumber({}, "value")).toBeNull();
  });
});

describe("parseClockDuration", () => {
  it("parses minutes and hours", () => {
    expect(parseClockDuration("3:21")).toBe(201);
    expect(parseClockDuration("1:02:03")).toBe(3723);
    expect(parseClockDuration("0:00")).toBe(0);
  });

  it("rejects a part that is not digits", () => {
    // `"1:"` is not 60: the empty part is junk, not zero.
    expect(parseClockDuration("1:")).toBeNull();
    expect(parseClockDuration(":30")).toBeNull();
    expect(parseClockDuration("1:2a")).toBeNull();
    expect(parseClockDuration("1: 2")).toBeNull();
    expect(parseClockDuration("-1:30")).toBeNull();
    expect(parseClockDuration("1:30.5")).toBeNull();
  });

  it("rejects the wrong number of parts and empty input", () => {
    expect(parseClockDuration("30")).toBeNull();
    expect(parseClockDuration("1:2:3:4")).toBeNull();
    expect(parseClockDuration("")).toBeNull();
    expect(parseClockDuration(null)).toBeNull();
  });

  it("bounds durations to one day", () => {
    expect(parseClockDuration("23:59:59")).toBe(86_399);
    expect(parseClockDuration("24:00:00")).toBe(86_400);
    expect(parseClockDuration("24:00:01")).toBeNull();
    expect(parseClockDuration("999999999:59")).toBeNull();
  });
});

describe("normalizeUrl", () => {
  it("resolves protocol-relative URLs to https", () => {
    expect(normalizeUrl("//i.ytimg.com/vi/abc/default.jpg")).toBe(
      "https://i.ytimg.com/vi/abc/default.jpg"
    );
  });

  it("leaves absolute and non-URL strings alone", () => {
    expect(normalizeUrl("https://i.ytimg.com/vi/abc/default.jpg")).toBe(
      "https://i.ytimg.com/vi/abc/default.jpg"
    );
    expect(normalizeUrl("/relative.jpg")).toBe("/relative.jpg");
  });
});
