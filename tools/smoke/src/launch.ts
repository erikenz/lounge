/**
 * Launching the Electron app under `LOUNGE_SMOKE=1`.
 *
 * Spawn strategy (same documented choice as `@lounge/fixture-recorder`): run
 * the Electron executable directly with the app directory as its single
 * argument. Electron resolves the app through `<app>/package.json`'s `main`
 * field (apps/music -> out/main/index.js), so no electron-vite dev server sits
 * in the middle and the child process we watch is the real app. The binary is
 * located on disk instead of being imported, which keeps `electron` out of
 * this package's dependencies.
 *
 * The spawn function is injectable so the launch contract (binary, argv, env)
 * is testable without ever starting a GUI.
 */

import { existsSync } from "node:fs";
import path from "node:path";

export type FileExists = (candidate: string) => boolean;

export interface LaunchPlan {
  readonly appPath: string;
  readonly command: string;
}

export interface PlanLaunchOptions {
  readonly appDir: string;
  readonly repoRoot: string;
  readonly fileExists?: FileExists;
}

/** The slice of `ChildProcess` this CLI actually uses. */
export interface ChildProcessLike {
  /** Exit status once the child exited; null while it is still running. */
  readonly exitCode: number | null;
  /** Terminating signal once the child was signalled; null otherwise. */
  readonly signalCode: NodeJS.Signals | null;
  readonly pid?: number | undefined;
  readonly stderr: {
    destroy: () => void;
    off: (event: "data", listener: (chunk: Buffer | string) => void) => void;
    on: (event: "data", listener: (chunk: Buffer | string) => void) => void;
  } | null;
  readonly stdout: {
    destroy: () => void;
    off: (event: "data", listener: (chunk: Buffer | string) => void) => void;
    on: (event: "data", listener: (chunk: Buffer | string) => void) => void;
  } | null;
  kill: (signal?: NodeJS.Signals) => boolean;
  on: {
    (
      event: "exit",
      listener: (code: number | null, signal: NodeJS.Signals | null) => void
    ): void;
    (event: "error", listener: (error: Error) => void): void;
  };
}

export interface SpawnOptions {
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly stdio: readonly ["ignore", "pipe", "pipe"];
}

export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => ChildProcessLike;

export interface StartAppOptions {
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly debugState: boolean;
  readonly plan: LaunchPlan;
  readonly settings: boolean;
  readonly spawnFn: SpawnFn;
  readonly userDataDir: string;
}

const ELECTRON_DIST_BINARIES = [
  "dist/electron",
  "dist/electron.exe",
  "dist/Electron.app/Contents/MacOS/Electron",
] as const;

const electronCandidates = (
  appDir: string,
  repoRoot: string
): readonly string[] => {
  const candidates = [appDir, repoRoot].flatMap((root) =>
    ELECTRON_DIST_BINARIES.map((binary) =>
      path.join(root, "node_modules", "electron", binary)
    )
  );
  // The .bin shim is a shell script on macOS/Linux; on Windows it is a `.cmd`
  // (or extensionless shell script) that spawn cannot execute directly.
  if (process.platform !== "win32") {
    candidates.push(path.join(appDir, "node_modules", ".bin", "electron"));
  }
  return candidates;
};

export const resolveElectronBinary = (options: PlanLaunchOptions): string => {
  const { appDir, repoRoot, fileExists = existsSync } = options;
  const candidates = electronCandidates(appDir, repoRoot);
  const found = candidates.find((candidate) => fileExists(candidate));
  if (found === undefined) {
    throw new Error(
      [
        "Could not find the Electron binary. Looked in:",
        ...candidates.map((candidate) => `  - ${candidate}`),
        "Run `pnpm install` (the root postinstall runs install-electron).",
      ].join("\n")
    );
  }
  return found;
};

export const planLaunch = (options: PlanLaunchOptions): LaunchPlan => {
  const { appDir, fileExists = existsSync } = options;
  const packageJson = path.join(appDir, "package.json");
  if (!fileExists(packageJson)) {
    throw new Error(
      [
        `No app package.json at ${packageJson}.`,
        "Point --app at the Electron app directory (default: apps/music).",
      ].join("\n")
    );
  }
  // The smoke run drives the BUILT app: launching unbuilt sources would test
  // the wrong thing, so a missing bundle is its own, explicit error.
  const mainBundle = path.join(appDir, "out", "main", "index.js");
  if (!fileExists(mainBundle)) {
    throw new Error(
      [
        `The app is not built: ${mainBundle} is missing.`,
        "Build it first: pnpm -F lounge-music build (or pnpm smoke, which builds through turbo).",
      ].join("\n")
    );
  }
  return {
    appPath: appDir,
    command: resolveElectronBinary({ ...options, fileExists }),
  };
};

/**
 * Child environment: the smoke flags, and `ELECTRON_RUN_AS_NODE` removed.
 *
 * The latter is non-negotiable (same trap the recorder documents): this shell
 * exports `ELECTRON_RUN_AS_NODE=1`, which makes Electron behave as plain Node
 * and the app never starts. `LOUNGE_USER_DATA` points at a disposable
 * directory created by the CLI, so the run cannot touch the real login
 * session or settings. `LOUNGE_REMOTE_DEBUGGING=0` closes the dev build's
 * default CDP port, so parallel smoke runs cannot collide on 9222; an agent
 * who wants CDP during smoke still sets `LOUNGE_REMOTE_DEBUGGING_PORT`, which
 * wins over the enable switch in the app.
 */
export const buildChildEnv = (
  baseEnv: NodeJS.ProcessEnv,
  userDataDir: string,
  options: { readonly debugState: boolean; readonly settings: boolean }
): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined && key !== "ELECTRON_RUN_AS_NODE") {
      env[key] = value;
    }
  }
  env.LOUNGE_SMOKE = "1";
  env.LOUNGE_USER_DATA = path.resolve(userDataDir);
  env.LOUNGE_REMOTE_DEBUGGING = "0";
  if (options.settings) {
    env.LOUNGE_SETTINGS = "1";
  }
  if (options.debugState) {
    env.LOUNGE_DEBUG_STATE = "1";
  }
  return env;
};

export const startApp = (options: StartAppOptions): ChildProcessLike => {
  const { baseEnv, debugState, plan, settings, spawnFn, userDataDir } = options;
  return spawnFn(plan.command, [plan.appPath], {
    cwd: plan.appPath,
    env: buildChildEnv(baseEnv, userDataDir, { debugState, settings }),
    stdio: ["ignore", "pipe", "pipe"],
  });
};
