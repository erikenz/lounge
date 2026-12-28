import { describe, expect, it } from "vitest";

import {
  formatRoomCode,
  generateRoomCode,
  normalizeRoomCode,
  ROOM_CODE_LENGTH,
} from "./codes";

describe("room codes", () => {
  it("are long, lowercase and drawn from the unambiguous alphabet", () => {
    const code = generateRoomCode();

    expect(code).toHaveLength(ROOM_CODE_LENGTH);
    expect(code).toMatch(/^[a-z2-9]+$/u);
    expect(code).not.toContain("i");
    expect(code).not.toContain("l");
    expect(code).not.toContain("o");
    expect(code).not.toContain("0");
    expect(code).not.toContain("1");
  });

  it("formats into paste-friendly groups and normalizes back", () => {
    const code = generateRoomCode();
    const formatted = formatRoomCode(code);

    expect(formatted).toContain("-");
    expect(normalizeRoomCode(formatted)).toBe(code);
    expect(normalizeRoomCode(`  ${formatted.toUpperCase()}  `)).toBe(code);
  });

  it("rejects short, long, or foreign characters", () => {
    expect(normalizeRoomCode("abc")).toBeUndefined();
    expect(normalizeRoomCode("i".repeat(ROOM_CODE_LENGTH))).toBeUndefined();
    expect(normalizeRoomCode("0".repeat(ROOM_CODE_LENGTH))).toBeUndefined();
  });
});
