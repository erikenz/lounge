/**
 * Argument parsing for `lounge-record`.
 *
 * Pure by design: `parseArgs` never reads `process`, and `resolveOptions` takes
 * the repo root and cwd as inputs. Both are unit-tested directly; the CLI only
 * feeds them real values.
 */

import path from "node:path";

import { UsageError } from "./errors.ts";

/** Fixture destination, relative to the repo root. */
export const DEFAULT_OUT_DIR = "packages/testing/fixtures/recorded";
/** Electron app directory, relative to the repo root. */
export const DEFAULT_APP_DIR = "apps/music";

export const USAGE = `lounge-record — record YouTube Music InnerTube traffic as fixtures

Usage: lounge-record [options]

Options:
  --out <dir>        Directory the fixtures are written to.
                     Default: ${DEFAULT_OUT_DIR}
  --app <path>       Electron app directory to launch (must contain package.json).
                     Default: ${DEFAULT_APP_DIR}
  --duration <sec>   Stop recording automatically after this many seconds.
                     Default: run until Ctrl-C.
  -h, --help         Print this help text.

Relative --out/--app values resolve against the current directory; the defaults
resolve against the repo root. The app must be built first
(pnpm -F lounge-music build) and you must be logged into YouTube Music.
`;

export interface ParsedArgs {
  readonly app: string | undefined;
  readonly durationSeconds: number | undefined;
  readonly help: boolean;
  readonly out: string | undefined;
}

export interface ResolveContext {
  readonly cwd: string;
  readonly repoRoot: string;
}

export interface RecordOptions {
  readonly appPath: string;
  readonly durationSeconds: number | undefined;
  readonly help: boolean;
  readonly outDir: string;
}

interface FlagToken {
  readonly inline: string | undefined;
  readonly name: string;
}

interface Accumulator {
  app?: string;
  durationSeconds?: number;
  help: boolean;
  out?: string;
}

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--app",
  "--duration",
  "--out",
]);

const splitToken = (token: string): FlagToken => {
  const separator = token.indexOf("=");
  if (token.startsWith("--") && separator > 2) {
    return {
      inline: token.slice(separator + 1),
      name: token.slice(0, separator),
    };
  }
  return { inline: undefined, name: token };
};

const parseDuration = (raw: string): number => {
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new UsageError(
      `--duration expects a positive number of seconds, got "${raw}"`
    );
  }
  return seconds;
};

const assignValue = (
  accumulator: Accumulator,
  flag: string,
  raw: string
): void => {
  if (raw.trim() === "") {
    throw new UsageError(`${flag} needs a value`);
  }
  switch (flag) {
    case "--app": {
      accumulator.app = raw;
      break;
    }
    case "--out": {
      accumulator.out = raw;
      break;
    }
    case "--duration": {
      accumulator.durationSeconds = parseDuration(raw);
      break;
    }
    default: {
      throw new UsageError(`unknown argument "${flag}"`);
    }
  }
};

export const parseArgs = (argv: readonly string[]): ParsedArgs => {
  const accumulator: Accumulator = { help: false };
  let pendingFlag: string | undefined;

  for (const token of argv) {
    if (pendingFlag !== undefined) {
      if (token.startsWith("--")) {
        throw new UsageError(`${pendingFlag} needs a value`);
      }
      assignValue(accumulator, pendingFlag, token);
      pendingFlag = undefined;
      continue;
    }

    const { inline, name } = splitToken(token);
    if (name === "-h" || name === "--help") {
      if (inline !== undefined) {
        throw new UsageError("--help takes no value");
      }
      accumulator.help = true;
      continue;
    }
    if (!VALUE_FLAGS.has(name)) {
      throw new UsageError(`unknown argument "${token}"`);
    }
    if (inline === undefined) {
      pendingFlag = name;
    } else {
      assignValue(accumulator, name, inline);
    }
  }

  if (pendingFlag !== undefined) {
    throw new UsageError(`${pendingFlag} needs a value`);
  }

  return {
    app: accumulator.app,
    durationSeconds: accumulator.durationSeconds,
    help: accumulator.help,
    out: accumulator.out,
  };
};

const resolveTarget = (
  value: string | undefined,
  fallback: string,
  context: ResolveContext
): string => {
  if (value === undefined) {
    return path.resolve(context.repoRoot, fallback);
  }
  return path.resolve(context.cwd, value);
};

export const resolveOptions = (
  parsed: ParsedArgs,
  context: ResolveContext
): RecordOptions => ({
  appPath: resolveTarget(parsed.app, DEFAULT_APP_DIR, context),
  durationSeconds: parsed.durationSeconds,
  help: parsed.help,
  outDir: resolveTarget(parsed.out, DEFAULT_OUT_DIR, context),
});
