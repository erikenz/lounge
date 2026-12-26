import { describe, expect, it } from "vitest";

import { ALLOWED_PERMISSIONS, isPermissionGranted } from "./permissions";

describe(isPermissionGranted, () => {
  it("denies every permission by default", () => {
    for (const permission of [
      "notifications",
      "geolocation",
      "media",
      "clipboard-read",
      "a-permission-that-does-not-exist",
    ]) {
      expect(isPermissionGranted(permission)).toBe(false);
    }
  });

  it("grants only what an explicit allowlist names", () => {
    expect(isPermissionGranted("notifications", ["notifications"])).toBe(true);
    expect(isPermissionGranted("geolocation", ["notifications"])).toBe(false);
  });

  it("ships exactly the documented allowlist", () => {
    // Write only: the page must never read the clipboard.
    expect(ALLOWED_PERMISSIONS).toStrictEqual(["clipboard-sanitized-write"]);
  });
});
