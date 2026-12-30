#!/usr/bin/env node
/**
 * `lounge-smoke` — launch the built Lounge app in smoke mode and report the
 * verdict.
 *
 * The CLI itself never inspects the app: it launches the built Electron
 * binary with `LOUNGE_SMOKE=1` and a disposable `LOUNGE_USER_DATA`, waits for
 * the app's one-line JSON report on stdout, and exits with the verdict. The
 * app does its own bookkeeping (see `apps/music/src/main/smoke.ts`).
 *
 * Node runs this TypeScript file directly (type stripping, Node >= 22.18), so
 * imports carry explicit `.ts` extensions and every script here stays
 * erasable.
 */

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { parseArgs, resolveOptions, USAGE } from "./args.ts";
import type { SmokeOptions } from "./args.ts";
import { describeError, UsageError } from "./errors.ts";
import { planLaunch, startApp } from "./launch.ts";
import type { ChildProcessLike, SpawnFn } from "./launch.ts";
import { parseSmokeReportLine } from "./report-line.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const APP_PREFIX = "[app] ";
const FORCE_KILL_DELAY_MS = 10_000;

/**
 * Removes the disposable user-data directory without turning a passing smoke
 * into a cleanup crash. Windows releases Chromium's cache handles slightly
 * after `app.exit`; `rmSync` retries EBUSY/EPERM for recursive removals.
 */
const removeUserDataDir = (directory: string): void => {
  try {
    rmSync(directory, {
      force: true,
      maxRetries: 10,
      recursive: true,
      retryDelay: 50,
    });
  } catch (error: unknown) {
    console.error(
      `[lounge-smoke] could not remove temporary user data at ${directory}: ${describeError(error)}`
    );
  }
};

const spawnProcess: SpawnFn = (command, args, options) =>
  spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: [...options.stdio],
  });

/**
 * Streams child output line by line, tagged so it is never mistaken for ours.
 *
 * Returns a cleanup that detaches and destroys the pipe. Destroying is what
 * lets the CLI exit: a grandchild that outlives the app keeps the pipe open,
 * and an open pipe keeps Node's event loop alive even after the child exited.
 */
const pipePrefixed = (
  stream: ChildProcessLike["stdout"],
  prefix: string,
  sink: NodeJS.WriteStream
): (() => void) | undefined => {
  if (stream === null) {
    return undefined;
  }
  let buffered = "";
  const onData = (chunk: Buffer | string): void => {
    buffered += String(chunk);
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      sink.write(`${prefix}${line}\n`);
    }
  };
  stream.on("data", onData);
  return () => {
    stream.off("data", onData);
    if (buffered !== "") {
      sink.write(`${prefix}${buffered}\n`);
    }
    stream.destroy();
  };
};

interface RunOutcome {
  readonly exited: boolean;
  readonly report: { readonly ok: boolean } | undefined;
}

/**
 * Watches one app process until its smoke report arrives or the child exits.
 *
 * Only the stdout line is the verdict; stderr is streamed tagged for humans
 * and never parsed. The returned promise always settles: a child that never
 * reports and never exits is the timeout's problem, handled by the caller.
 */
const watchApp = (child: ChildProcessLike): Promise<RunOutcome> =>
  // oxlint-disable-next-line promise/avoid-new -- child_process reports exit through callbacks; a promise is the bridge to await.
  new Promise<RunOutcome>((resolve) => {
    let settled = false;
    const settle = (outcome: RunOutcome): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(outcome);
    };

    let buffered = "";
    child.stdout?.on("data", (chunk: Buffer | string) => {
      buffered += String(chunk);
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        const report = parseSmokeReportLine(line);
        if (report !== undefined) {
          settle({ exited: false, report });
        }
      }
    });
    child.on("exit", () => {
      settle({ exited: true, report: undefined });
    });
    child.on("error", (error) => {
      console.error(
        `[lounge-smoke] could not start the app: ${describeError(error)}`
      );
      settle({ exited: true, report: undefined });
    });
  });

const stopChild = (child: ChildProcessLike): void => {
  child.kill("SIGTERM");
  setTimeout(() => {
    child.kill("SIGKILL");
  }, FORCE_KILL_DELAY_MS).unref();
};

const main = (): void => {
  let options: SmokeOptions;
  try {
    const parsed = parseArgs(process.argv.slice(2));
    if (parsed.help) {
      console.log(USAGE);
      process.exitCode = 0;
      return;
    }
    options = resolveOptions(parsed, {
      cwd: process.cwd(),
      repoRoot: REPO_ROOT,
    });
  } catch (error: unknown) {
    if (error instanceof UsageError) {
      console.error(`${describeError(error)}\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  try {
    const plan = planLaunch({
      appDir: options.appPath,
      repoRoot: REPO_ROOT,
    });
    const userDataDir = mkdtempSync(path.join(tmpdir(), "lounge-smoke-"));
    const child = startApp({
      baseEnv: process.env,
      debugState: options.debugState,
      plan,
      settings: options.settings,
      spawnFn: spawnProcess,
      userDataDir,
    });
    const detachStdout = pipePrefixed(child.stdout, APP_PREFIX, process.stdout);
    const detachStderr = pipePrefixed(child.stderr, APP_PREFIX, process.stderr);

    let finished = false;
    const finish = (exitCode: number, message?: string): void => {
      if (finished) {
        return;
      }
      finished = true;
      if (message !== undefined) {
        console.error(`[lounge-smoke] ${message}`);
      }
      if (child.exitCode === null && child.signalCode === null) {
        stopChild(child);
      }
      detachStdout?.();
      detachStderr?.();
      if (!options.keepUserData) {
        removeUserDataDir(userDataDir);
      }
      process.exitCode = exitCode;
    };

    const overallTimer = setTimeout(() => {
      finish(
        1,
        `timed out after ${Math.round(options.timeoutMs / 1000)}s without a smoke report`
      );
    }, options.timeoutMs);

    const watch = async (): Promise<void> => {
      const outcome = await watchApp(child);
      if (outcome.report !== undefined) {
        console.log(JSON.stringify(outcome.report));
        finish(outcome.report.ok ? 0 : 1);
        return;
      }
      // Either the app died on its own or failed to start: no verdict came,
      // and both are failures worth reporting immediately.
      finish(1, "the app exited without a smoke report");
    };
    void watch().finally(() => {
      clearTimeout(overallTimer);
    });
  } catch (error: unknown) {
    console.error(`[lounge-smoke] ${describeError(error)}`);
    process.exitCode = 1;
  }
};

main();
