/**
 * Whether the running macOS bundle carries a real code signature.
 *
 * The release artifacts are unsigned while there is no paid Apple Developer
 * certificate, and two macOS features depend on signing: Squirrel.Mac refuses
 * in-place updates and UNUserNotificationCenter rejects notifications. Detecting
 * the signature lets the app report those features honestly instead of offering
 * a button that always fails. Once a certificate is configured the same check
 * turns them back on automatically.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

const AD_HOC_SIGNATURE = /^\s*Signature=adhoc\s*$/imu;
const DEVELOPER_AUTHORITY = /^\s*Authority=/imu;

/** Parses `codesign -dv --verbose=2` output. */
export const codesignOutputIsSigned = (
  status: number | null,
  output: string
): boolean =>
  status === 0 &&
  DEVELOPER_AUTHORITY.test(output) &&
  !AD_HOC_SIGNATURE.test(output);

/** Resolves the `.app` bundle from the executable inside Contents/MacOS. */
export const macAppBundlePath = (execPath: string = process.execPath): string =>
  path.resolve(execPath, "../../..");

/** True on non-macOS, or when the packaged `.app` is signed. */
export const isMacAppSigned = (
  execPath: string = process.execPath
): boolean => {
  if (process.platform !== "darwin") {
    return true;
  }
  try {
    const result = spawnSync(
      "codesign",
      ["-dv", "--verbose=2", macAppBundlePath(execPath)],
      { encoding: "utf-8", timeout: 5000 }
    );
    const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    return codesignOutputIsSigned(result.status, output);
  } catch {
    return false;
  }
};
