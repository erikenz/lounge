import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildChildEnv,
  planLaunch,
  resolveElectronBinary,
  startApp,
} from "./spawn-app.ts";
import type {
  ChildProcessLike,
  LaunchPlan,
  SpawnFn,
  SpawnOptions,
} from "./spawn-app.ts";

const REPO_ROOT = "/work/lounge";
const APP_PATH = "/work/lounge/apps/music";
const ELECTRON = path.join(
  APP_PATH,
  "node_modules",
  "electron",
  "dist",
  "electron"
);

interface SpawnCall {
  readonly args: readonly string[];
  readonly command: string;
  readonly options: SpawnOptions;
}

const nothing = (): void => {
  /* fake child never emits */
};

const makeFakeSpawn =
  (calls: SpawnCall[]): SpawnFn =>
  (command, args, options) => {
    calls.push({ args, command, options });
    const child: ChildProcessLike = {
      kill: () => true,
      on: () => nothing,
      pid: 4321,
      stderr: null,
      stdout: null,
    };
    return child;
  };

describe(buildChildEnv, () => {
  it("drops ELECTRON_RUN_AS_NODE so Electron starts as a GUI app", () => {
    const env = buildChildEnv(
      { ELECTRON_RUN_AS_NODE: "1", HOME: "/home/me", PATH: "/usr/bin" },
      "/tmp/fixtures"
    );

    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.HOME).toBe("/home/me");
    expect(env.PATH).toBe("/usr/bin");
  });

  it("points LOUNGE_RECORD_FIXTURES at the absolute output dir", () => {
    const env = buildChildEnv({}, "fixtures/recorded");

    expect(env.LOUNGE_RECORD_FIXTURES).toBe(path.resolve("fixtures/recorded"));
  });

  it("adds only the fixture flag and the debug-port opt-out to a bare env", () => {
    const env = buildChildEnv({}, "/tmp/fixtures");

    expect(Object.keys(env)).toStrictEqual([
      "LOUNGE_RECORD_FIXTURES",
      "LOUNGE_REMOTE_DEBUGGING",
    ]);
    // A recording session needs no debugging client, and an open default
    // CDP port would collide with a concurrently running dev instance.
    expect(env.LOUNGE_REMOTE_DEBUGGING).toBe("0");
  });
});

describe(resolveElectronBinary, () => {
  it("prefers the app-local Electron binary", () => {
    expect(
      resolveElectronBinary({
        appPath: APP_PATH,
        fileExists: (candidate) => candidate === ELECTRON,
        repoRoot: REPO_ROOT,
      })
    ).toBe(ELECTRON);
  });

  it("falls back to the root store binary", () => {
    const rootBinary = path.join(
      REPO_ROOT,
      "node_modules",
      "electron",
      "dist",
      "electron"
    );

    expect(
      resolveElectronBinary({
        appPath: APP_PATH,
        fileExists: (candidate) => candidate === rootBinary,
        repoRoot: REPO_ROOT,
      })
    ).toBe(rootBinary);
  });

  it("explains itself when no binary exists", () => {
    expect(() =>
      resolveElectronBinary({
        appPath: APP_PATH,
        fileExists: () => false,
        repoRoot: REPO_ROOT,
      })
    ).toThrow(/Could not find the Electron binary/u);
  });
});

describe(planLaunch, () => {
  it("launches the electron binary with the app directory as its argument", () => {
    const plan = planLaunch({
      appPath: APP_PATH,
      fileExists: (candidate) =>
        candidate === ELECTRON ||
        candidate === path.join(APP_PATH, "package.json"),
      repoRoot: REPO_ROOT,
    });

    expect(plan).toStrictEqual({ appPath: APP_PATH, command: ELECTRON });
  });

  it("rejects an app path without package.json", () => {
    expect(() =>
      planLaunch({
        appPath: "/work/lounge/apps/nope",
        fileExists: () => false,
        repoRoot: REPO_ROOT,
      })
    ).toThrow(/No app package.json/u);
  });
});

describe(startApp, () => {
  it("spawns the planned command with the fixture env and piped output", () => {
    const calls: SpawnCall[] = [];
    const fake = makeFakeSpawn(calls);
    const plan: LaunchPlan = { appPath: APP_PATH, command: ELECTRON };

    const child = startApp({
      appPath: APP_PATH,
      baseEnv: { ELECTRON_RUN_AS_NODE: "1", HOME: "/home/me" },
      outDir: "/tmp/fixtures",
      plan,
      repoRoot: REPO_ROOT,
      spawnFn: fake,
    });

    expect(child.pid).toBe(4321);
    expect(calls).toHaveLength(1);

    const [call] = calls;

    expect(call?.command).toBe(ELECTRON);
    expect(call?.args).toStrictEqual([APP_PATH]);
    expect(call?.options.cwd).toBe(APP_PATH);
    expect(call?.options.stdio).toStrictEqual(["ignore", "pipe", "pipe"]);
    expect(call?.options.env.LOUNGE_RECORD_FIXTURES).toBe(
      path.resolve("/tmp/fixtures")
    );
    expect(call?.options.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(call?.options.env.HOME).toBe("/home/me");
  });
});
