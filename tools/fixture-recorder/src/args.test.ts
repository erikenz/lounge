import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_APP_DIR,
  DEFAULT_OUT_DIR,
  parseArgs,
  resolveOptions,
} from "./args.ts";
import { UsageError } from "./errors.ts";

const context = {
  cwd: "/work/lounge/tools/fixture-recorder",
  repoRoot: "/work/lounge",
};

describe(parseArgs, () => {
  it("applies no overrides and no help by default", () => {
    expect(parseArgs([])).toStrictEqual({
      app: undefined,
      durationSeconds: undefined,
      help: false,
      out: undefined,
    });
  });

  it("reads --out, --app and --duration with separate values", () => {
    expect(
      parseArgs(["--out", "/tmp/fx", "--app", "apps/music", "--duration", "30"])
    ).toStrictEqual({
      app: "apps/music",
      durationSeconds: 30,
      help: false,
      out: "/tmp/fx",
    });
  });

  it("reads the --flag=value form", () => {
    expect(parseArgs(["--out=/tmp/fx", "--duration=2.5"])).toStrictEqual({
      app: undefined,
      durationSeconds: 2.5,
      help: false,
      out: "/tmp/fx",
    });
  });

  it("handles --help and -h", () => {
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-h"]).help).toBe(true);
  });

  it("rejects an unknown flag", () => {
    expect(() => parseArgs(["--nope"])).toThrow(UsageError);
    expect(() => parseArgs(["--nope"])).toThrow(/unknown argument "--nope"/u);
  });

  it("rejects a flag without a value", () => {
    expect(() => parseArgs(["--out"])).toThrow(/--out needs a value/u);
    expect(() => parseArgs(["--out", "--app"])).toThrow(/--out needs a value/u);
    expect(() => parseArgs(["--duration="])).toThrow(
      /--duration needs a value/u
    );
  });

  it("rejects a non-positive or non-numeric duration", () => {
    expect(() => parseArgs(["--duration", "0"])).toThrow(/positive number/u);
    expect(() => parseArgs(["--duration", "-5"])).toThrow(/positive number/u);
    expect(() => parseArgs(["--duration", "soon"])).toThrow(/positive number/u);
  });

  it("rejects a value given to --help", () => {
    expect(() => parseArgs(["--help=1"])).toThrow(UsageError);
  });
});

describe(resolveOptions, () => {
  it("resolves defaults against the repo root", () => {
    expect(resolveOptions(parseArgs([]), context)).toStrictEqual({
      appPath: path.resolve(context.repoRoot, DEFAULT_APP_DIR),
      durationSeconds: undefined,
      help: false,
      outDir: path.resolve(context.repoRoot, DEFAULT_OUT_DIR),
    });
  });

  it("resolves user-supplied relative paths against the cwd", () => {
    const options = resolveOptions(
      parseArgs(["--out", "fixtures/recorded", "--app", "../music"]),
      context
    );

    expect(options.outDir).toBe(path.resolve(context.cwd, "fixtures/recorded"));
    expect(options.appPath).toBe(path.resolve(context.cwd, "../music"));
  });

  it("keeps absolute paths untouched", () => {
    const options = resolveOptions(parseArgs(["--out", "/tmp/fx"]), context);

    expect(options.outDir).toBe(path.resolve("/tmp/fx"));
  });

  it("passes the duration through", () => {
    expect(
      resolveOptions(parseArgs(["--duration", "12"]), context).durationSeconds
    ).toBe(12);
  });
});
