#!/usr/bin/env node
/**
 * `lounge-record` — record real YouTube Music InnerTube traffic as fixtures.
 *
 * The CLI itself never touches CDP: it launches the app with
 * LOUNGE_RECORD_FIXTURES pointing at a directory, the app's main process talks
 * to the debugger and writes JSON dumps there, and this CLI watches the child,
 * then verifies and reports what landed on disk.
 *
 * Node runs this TypeScript file directly (type stripping, Node >= 22.18), so
 * imports carry explicit `.ts` extensions and every script here stays erasable.
 */

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { parseArgs, resolveOptions, USAGE } from "./args.ts";
import type { RecordOptions } from "./args.ts";
import { describeError, UsageError } from "./errors.ts";
import { formatScanReport, scanRecordedFiles } from "./scan.ts";
import { planLaunch, startApp } from "./spawn-app.ts";
import type { SpawnFn, StreamLike } from "./spawn-app.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const APP_PREFIX = "[app] ";
const FORCE_KILL_DELAY_MS = 10_000;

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
 * lets the CLI exit: a grandchild that outlives the app keeps the pipe open, and
 * an open pipe keeps Node's event loop alive even after the child has exited.
 */
const pipePrefixed = (stream: StreamLike | null): (() => void) | undefined => {
  if (stream === null) {
    return undefined;
  }
  let buffered = "";
  const onData = (chunk: Buffer | string): void => {
    buffered += String(chunk);
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      process.stdout.write(`${APP_PREFIX}${line}\n`);
    }
  };
  stream.on("data", onData);
  return () => {
    stream.off("data", onData);
    stream.destroy();
  };
};

const printPlan = (options: RecordOptions): void => {
  const timing =
    options.durationSeconds === undefined
      ? "until Ctrl-C"
      : `${String(options.durationSeconds)}s`;
  console.log("Lounge Music fixture recorder");
  console.log(`  app       : ${options.appPath}`);
  console.log(`  output    : ${options.outDir}`);
  console.log(`  duration  : ${timing}`);
  console.log(
    "  endpoints : player, next, browse, get_lyrics, get_transcript, heartbeat"
  );
  console.log(
    "  redaction : Authorization/Cookie are stripped by the app; the CLI rescans and fails on leaks"
  );
  console.log(
    "  sign-in   : log into YouTube Music in the window that opens (agents cannot log in)"
  );
  console.log("");
};

const runApp = (options: RecordOptions): Promise<number> =>
  // oxlint-disable-next-line promise/avoid-new -- child_process reports exit through callbacks; a promise is the bridge to await.
  new Promise<number>((resolve) => {
    const plan = planLaunch({ appPath: options.appPath, repoRoot: REPO_ROOT });
    console.log(`Launching ${plan.command} ${plan.appPath}`);

    const child = startApp({
      appPath: plan.appPath,
      baseEnv: process.env,
      outDir: options.outDir,
      plan,
      repoRoot: REPO_ROOT,
      spawnFn: spawnProcess,
    });
    const detachStdout = pipePrefixed(child.stdout);
    const detachStderr = pipePrefixed(child.stderr);

    let settled = false;
    let stopping = false;
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
    let durationTimer: ReturnType<typeof setTimeout> | undefined;

    const requestStop = (): void => {
      if (stopping) {
        return;
      }
      stopping = true;
      console.log(
        "Stopping the app (SIGTERM); force-killing in 10s if it hangs."
      );
      child.kill("SIGTERM");
      forceKillTimer = setTimeout(() => {
        child.kill("SIGKILL");
      }, FORCE_KILL_DELAY_MS);
    };

    const finish = (code: number): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (forceKillTimer !== undefined) {
        clearTimeout(forceKillTimer);
      }
      if (durationTimer !== undefined) {
        clearTimeout(durationTimer);
      }
      detachStdout?.();
      detachStderr?.();
      process.removeListener("SIGINT", requestStop);
      process.removeListener("SIGTERM", requestStop);
      resolve(code);
    };

    if (options.durationSeconds !== undefined) {
      durationTimer = setTimeout(requestStop, options.durationSeconds * 1000);
    }

    process.on("SIGINT", requestStop);
    process.on("SIGTERM", requestStop);

    child.on("exit", (code) => {
      console.log(`App exited (code ${String(code ?? "none")}).`);
      finish(code ?? 0);
    });
    child.on("error", (error) => {
      console.error(`Could not start the app: ${error.message}`);
      finish(1);
    });
  });

const main = async (argv: readonly string[]): Promise<number> => {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }

  const options = resolveOptions(parsed, {
    cwd: process.cwd(),
    repoRoot: REPO_ROOT,
  });
  printPlan(options);
  mkdirSync(options.outDir, { recursive: true });

  await runApp(options);

  const result = scanRecordedFiles(options.outDir);
  console.log("");
  for (const line of formatScanReport(result)) {
    console.log(line);
  }
  return result.leaks.length > 0 ? 1 : 0;
};

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error: unknown) {
  console.error(`error: ${describeError(error)}`);
  if (error instanceof UsageError) {
    console.error("");
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    process.exitCode = 1;
  }
}
