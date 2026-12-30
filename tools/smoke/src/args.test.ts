import path from "node:path";

import { describe, expect, it } from "vitest";

import { DEFAULT_TIMEOUT_SECONDS, parseArgs, resolveOptions } from "./args.ts";
import { UsageError } from "./errors.ts";

describe("smoke args", () => {
  it("defaults to the repo app with a 90s cap and nothing opened", () => {
    const options = resolveOptions(parseArgs([]), {
      cwd: "/cwd",
      repoRoot: "/repo",
    });

    expect(options.appPath).toBe(path.resolve("/repo/apps/music"));
    expect(options.timeoutMs).toBe(DEFAULT_TIMEOUT_SECONDS * 1000);
    expect(options.settings).toBe(false);
    expect(options.debugState).toBe(false);
    expect(options.keepUserData).toBe(false);
  });

  it("accepts inline and spaced value flags and boolean flags", () => {
    const options = resolveOptions(
      parseArgs([
        "--app=custom/app",
        "--timeout",
        "30",
        "--settings",
        "--debug-state",
        "--keep-user-data",
      ]),
      { cwd: "/cwd", repoRoot: "/repo" }
    );

    expect(options.appPath).toBe(path.resolve("/cwd/custom/app"));
    expect(options.timeoutMs).toBe(30_000);
    expect(options.settings).toBe(true);
    expect(options.debugState).toBe(true);
    expect(options.keepUserData).toBe(true);
  });

  it("recognises --help and takes no value", () => {
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(() => parseArgs(["--help=1"])).toThrow(UsageError);
  });

  it.each([
    ["--unknown"],
    ["--timeout"],
    ["--timeout", "zero"],
    ["--timeout", "-5"],
    ["--app"],
    ["--settings=1"],
  ])("rejects %j with a usage error", (...argv) => {
    expect(() => parseArgs(argv)).toThrow(UsageError);
  });
});
