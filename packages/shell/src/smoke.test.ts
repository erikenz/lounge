import { describe, expect, it } from "vitest";

import {
  createSmokeRun,
  describeMainError,
  SMOKE_REPORT_PREFIX,
} from "./smoke";

/** A wall clock that advances one step per read, for deterministic timing. */
const tickingClock = (start: number, stepMs = 100): (() => number) => {
  let at = start;
  return () => {
    const value = at;
    at += stepMs;
    return value;
  };
};

describe("smoke run", () => {
  it("starts with a failing report: not loaded yet is not healthy", () => {
    const run = createSmokeRun();

    expect(run.report()).toStrictEqual({
      ok: false,
      loaded: false,
      loadedAtMs: null,
      mainErrors: [],
      rendererErrors: [],
      rendererCrashes: [],
    });
  });

  it("turns healthy only after a load with nothing to report", () => {
    const run = createSmokeRun(tickingClock(1000));
    run.noteLoaded();

    expect(run.report()).toStrictEqual({
      ok: true,
      loaded: true,
      loadedAtMs: 100,
      mainErrors: [],
      rendererErrors: [],
      rendererCrashes: [],
    });
  });

  it("keeps the first load time when the document reloads", () => {
    const run = createSmokeRun(tickingClock(1000));
    run.noteLoaded();
    run.noteLoaded();

    expect(run.report().loadedAtMs).toBe(100);
  });

  it("fails the verdict on a renderer crash even when loaded", () => {
    const run = createSmokeRun();
    run.noteLoaded();
    run.noteRendererGone("crashed");

    expect(run.report().ok).toBe(false);
    expect(run.report().rendererCrashes).toStrictEqual(["crashed"]);
  });

  it("fails the verdict on an unhandled main-process error", () => {
    const run = createSmokeRun();
    run.noteLoaded();
    run.noteMainError(new Error("boom"));
    const report = run.report();

    expect(report.ok).toBe(false);
    expect(report.mainErrors).toStrictEqual(["Error: boom"]);
  });

  it("collects error-level console messages as data, not verdict", () => {
    const run = createSmokeRun();
    run.noteLoaded();
    run.noteRendererConsole({
      level: "error",
      lineNumber: 12,
      message: "page script failed",
      sourceUrl: "https://music.youtube.com/app.js",
    });
    run.noteRendererConsole({
      level: "info",
      lineNumber: 1,
      message: "noise",
      sourceUrl: "https://music.youtube.com/app.js",
    });
    const report = run.report();

    expect(report.ok).toBe(true);
    expect(report.rendererErrors).toStrictEqual([
      "page script failed (https://music.youtube.com/app.js:12)",
    ]);
  });

  it("stringifies non-Error main failures", () => {
    expect(describeMainError("unhandled rejection")).toBe(
      "unhandled rejection"
    );
  });
});

describe("smoke report line", () => {
  it("serializes as one prefixed JSON line", () => {
    const run = createSmokeRun(tickingClock(0));
    run.noteLoaded();
    const line = SMOKE_REPORT_PREFIX + JSON.stringify(run.report());

    expect(line.startsWith("[lounge-smoke] {")).toBe(true);
    expect(line.split("\n")).toHaveLength(1);

    const parsed: unknown = JSON.parse(line.slice(SMOKE_REPORT_PREFIX.length));

    expect(parsed).toMatchObject({ ok: true, loaded: true });
  });
});
