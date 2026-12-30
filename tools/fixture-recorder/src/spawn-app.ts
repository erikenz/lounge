/**
 * Launching the Electron app under `LOUNGE_RECORD_FIXTURES`.
 *
 * Spawn strategy (documented choice): run the Electron executable directly with
 * the app directory as its single argument. Electron resolves the app through
 * `<app>/package.json`'s `main` field (apps/music -> out/main/index.js), so no
 * electron-vite dev server sits in the middle and the child process we watch is
 * the real app. The binary is located on disk instead of being imported, which
 * keeps `electron` out of this package's dependencies.
 *
 * The spawn function is injectable so the launch contract (binary, argv, env) is
 * testable without ever starting a GUI.
 */

import { existsSync } from "node:fs";
import path from "node:path";

export type FileExists = (candidate: string) => boolean;

export interface LaunchPlan {
  readonly appPath: string;
  readonly command: string;
}

export interface PlanLaunchOptions {
  readonly appPath: string;
  readonly repoRoot: string;
  readonly fileExists?: FileExists;
}

export interface StreamLike {
  destroy: () => void;
  off: (event: "data", listener: (chunk: Buffer | string) => void) => void;
  on: (event: "data", listener: (chunk: Buffer | string) => void) => void;
}

/** The slice of `ChildProcess` this CLI actually uses. */
export interface ChildProcessLike {
  readonly pid?: number | undefined;
  readonly stderr: StreamLike | null;
  readonly stdout: StreamLike | null;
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

export interface StartAppOptions extends PlanLaunchOptions {
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly outDir: string;
  readonly plan: LaunchPlan;
  readonly spawnFn: SpawnFn;
}

export interface ResolutionOptions {
  readonly appPath: string;
  readonly repoRoot: string;
  readonly fileExists?: FileExists;
}

const ELECTRON_DIST_BINARIES = [
  "dist/electron",
  "dist/electron.exe",
  "dist/Electron.app/Contents/MacOS/Electron",
] as const;

const electronCandidates = (
  appPath: string,
  repoRoot: string
): readonly string[] => {
  const candidates = [appPath, repoRoot].flatMap((root) =>
    ELECTRON_DIST_BINARIES.map((binary) =>
      path.join(root, "node_modules", "electron", binary)
    )
  );
  // The .bin shim is a shell script on macOS/Linux; on Windows it is a `.cmd`
  // (or extensionless shell script) that spawn cannot execute directly.
  if (process.platform !== "win32") {
    candidates.push(path.join(appPath, "node_modules", ".bin", "electron"));
  }
  return candidates;
};

export const resolveElectronBinary = (options: ResolutionOptions): string => {
  const { appPath, repoRoot, fileExists = existsSync } = options;
  const candidates = electronCandidates(appPath, repoRoot);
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
  const { appPath, fileExists = existsSync } = options;
  const packageJson = path.join(appPath, "package.json");
  if (!fileExists(packageJson)) {
    throw new Error(
      [
        `No app package.json at ${packageJson}.`,
        "Point --app at the built Electron app directory (default: apps/music).",
        "Build it first with `pnpm -F lounge-music build`.",
      ].join("\n")
    );
  }
  return {
    appPath,
    command: resolveElectronBinary({ ...options, fileExists }),
  };
};

/**
 * Child environment: the recorder flag, and `ELECTRON_RUN_AS_NODE` removed.
 *
 * The latter is non-negotiable. This shell exports ELECTRON_RUN_AS_NODE=1,
 * which makes Electron behave as plain Node: the app never opens a window and
 * immediately falls over on its Electron imports.
 *
 * LOUNGE_REMOTE_DEBUGGING=0 closes the dev build's default CDP port: a
 * recording session needs no debugging client, and an open 9222 would collide
 * with a concurrently running dev instance.
 */
export const buildChildEnv = (
  baseEnv: NodeJS.ProcessEnv,
  outDir: string
): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined && key !== "ELECTRON_RUN_AS_NODE") {
      env[key] = value;
    }
  }
  env.LOUNGE_RECORD_FIXTURES = path.resolve(outDir);
  env.LOUNGE_REMOTE_DEBUGGING = "0";
  return env;
};

export const startApp = (options: StartAppOptions): ChildProcessLike => {
  const { baseEnv, outDir, plan, spawnFn } = options;
  return spawnFn(plan.command, [plan.appPath], {
    cwd: plan.appPath,
    env: buildChildEnv(baseEnv, outDir),
    stdio: ["ignore", "pipe", "pipe"],
  });
};
