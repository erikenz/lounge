import path from "node:path";

import { describe, expect, it } from "vitest";

import { codesignOutputIsSigned, macAppBundlePath } from "./mac-signing";

const DEVELOPER_ID = `
Executable=/Applications/Lounge Music.app/Contents/MacOS/Lounge Music
Identifier=com.loungemusic.app
Format=app bundle with Mach-O universal (x86_64 arm64)
CodeDirectory v=20500 size=1234 flags=0x10000(runtime) hashes=1+7 location=embedded
Signature size=4700
Authority=Developer ID Application: Example Developer (TEAMID)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=Dec 30, 2026 at 12:00:00
`;

const AD_HOC = `
Executable=/Applications/Lounge Music.app/Contents/MacOS/Lounge Music
Identifier=com.loungemusic.app
Signature=adhoc
TeamIdentifier=not set
`;

describe(codesignOutputIsSigned, () => {
  it("accepts a Developer ID signed bundle", () => {
    expect(codesignOutputIsSigned(0, DEVELOPER_ID)).toBe(true);
  });

  it("rejects ad-hoc signatures and unsigned results", () => {
    expect(codesignOutputIsSigned(0, AD_HOC)).toBe(false);
    expect(codesignOutputIsSigned(1, "code object is not signed at all")).toBe(
      false
    );
    expect(codesignOutputIsSigned(null, "")).toBe(false);
  });
});

describe(macAppBundlePath, () => {
  it("resolves the app bundle from Contents/MacOS", () => {
    expect(
      macAppBundlePath(
        "/Applications/Lounge Music.app/Contents/MacOS/Lounge Music"
      )
    ).toBe(path.resolve("/Applications/Lounge Music.app"));
  });
});
