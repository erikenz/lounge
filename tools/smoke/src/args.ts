/**
 * Argument parsing for `lounge-smoke`.
 *
 * Pure by design: `parseArgs` never reads `process`, and `resolveOptions` takes
 * the repo root and cwd as inputs. Both are unit-tested directly; the CLI only
 * feeds them real values.
 */

import path from "node:path";

import { UsageError } from "./errors.ts";

/** Electron app directory, relative to the repo root. */
export const DEFAULT_APP_DIR = "apps/music";
/** Overall run cap, in seconds; the app's own deadline is shorter (60s). */
export const DEFAULT_TIMEOUT_SECONDS = 90;

export const USAGE = `lounge-smoke — launch the built Lounge app in smoke mode and report the verdict

Usage: lounge-smoke [options]

Options:
  --app <path>         Electron app directory to launch (must contain package.json).
                       Default: ${DEFAULT_APP_DIR}
  --timeout <sec>      Overall run cap. Default: ${DEFAULT_TIMEOUT_SECONDS}
  --settings           Also open the settings dialog (LOUNGE_SETTINGS=1).
  --debug-state        Also open the debug state overlay (LOUNGE_DEBUG_STATE=1).
  --keep-user-data     Keep the disposable user-data directory after the run.
  -h, --help           Print this help text.

Relative --app values resolve against the current directory; the default
resolves against the repo root. The app must be built first
(pnpm -F lounge-music build, or pnpm smoke, which builds through turbo).
The run always uses a disposable LOUNGE_USER_DATA directory, so it cannot
touch the real login session or settings.
`;

export interface ParsedArgs {
  readonly app: string | undefined;
  readonly debugState: boolean;
  readonly help: boolean;
  readonly keepUserData: boolean;
  readonly settings: boolean;
  readonly timeoutSeconds: number | undefined;
}

export interface ResolveContext {
  readonly cwd: string;
  readonly repoRoot: string;
}

export interface SmokeOptions {
  readonly appPath: string;
  readonly debugState: boolean;
  readonly help: boolean;
  readonly keepUserData: boolean;
  readonly settings: boolean;
  readonly timeoutMs: number;
}

interface FlagToken {
  readonly inline: string | undefined;
  readonly name: string;
}

interface Accumulator {
  app?: string;
  debugState: boolean;
  help: boolean;
  keepUserData: boolean;
  settings: boolean;
  timeoutSeconds?: number;
}

const VALUE_FLAGS: ReadonlySet<string> = new Set(["--app", "--timeout"]);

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

const parseTimeout = (raw: string): number => {
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new UsageError(
      `--timeout expects a positive number of seconds, got "${raw}"`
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
    case "--timeout": {
      accumulator.timeoutSeconds = parseTimeout(raw);
      break;
    }
    default: {
      throw new UsageError(`unknown argument "${flag}"`);
    }
  }
};

const assignFlag = (accumulator: Accumulator, flag: string): void => {
  switch (flag) {
    case "--settings": {
      accumulator.settings = true;
      break;
    }
    case "--debug-state": {
      accumulator.debugState = true;
      break;
    }
    case "--keep-user-data": {
      accumulator.keepUserData = true;
      break;
    }
    default: {
      throw new UsageError(`unknown argument "${flag}"`);
    }
  }
};

const BOOLEAN_FLAGS: ReadonlySet<string> = new Set([
  "--settings",
  "--debug-state",
  "--keep-user-data",
]);

export const parseArgs = (argv: readonly string[]): ParsedArgs => {
  const accumulator: Accumulator = {
    debugState: false,
    help: false,
    keepUserData: false,
    settings: false,
  };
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
    if (BOOLEAN_FLAGS.has(name)) {
      if (inline !== undefined) {
        throw new UsageError(`${name} takes no value`);
      }
      assignFlag(accumulator, name);
      continue;
    }
    if (VALUE_FLAGS.has(name)) {
      if (inline === undefined) {
        pendingFlag = name;
      } else {
        assignValue(accumulator, name, inline);
      }
      continue;
    }
    throw new UsageError(`unknown argument "${token}"`);
  }

  if (pendingFlag !== undefined) {
    throw new UsageError(`${pendingFlag} needs a value`);
  }

  return {
    app: accumulator.app,
    debugState: accumulator.debugState,
    help: accumulator.help,
    keepUserData: accumulator.keepUserData,
    settings: accumulator.settings,
    timeoutSeconds: accumulator.timeoutSeconds,
  };
};

export const resolveOptions = (
  parsed: ParsedArgs,
  context: ResolveContext
): SmokeOptions => {
  const appPath =
    parsed.app === undefined
      ? path.resolve(context.repoRoot, DEFAULT_APP_DIR)
      : path.resolve(context.cwd, parsed.app);
  return {
    appPath,
    debugState: parsed.debugState,
    help: parsed.help,
    keepUserData: parsed.keepUserData,
    settings: parsed.settings,
    timeoutMs: (parsed.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000,
  };
};
