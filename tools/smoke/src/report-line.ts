/**
 * The smoke report line contract, from the runner's side.
 *
 * The app (`apps/music/src/main/smoke.ts`) prints exactly one line on stdout
 * before exiting: this prefix followed by a JSON object whose `ok` field is
 * the verdict. The runner must never import app sources — it drives the
 * *built* app through a process boundary — so the prefix is mirrored here, and
 * the pairing is pinned by this file's tests plus the docs in
 * `docs/agents/testing.md`. Change both sides together.
 */

export const SMOKE_REPORT_PREFIX = "[lounge-smoke] ";

export interface SmokeReportLine {
  readonly ok: boolean;
}

/**
 * Extracts the verdict from one stdout line, or undefined when the line is
 * anything else (app logs, Chromium output). A prefix match with malformed or
 * non-conforming JSON is a hard error: a report that does not parse is not a
 * healthy run.
 */
const isSmokeReportLine = (value: unknown): value is SmokeReportLine =>
  typeof value === "object" &&
  value !== null &&
  "ok" in value &&
  typeof value.ok === "boolean";

export const parseSmokeReportLine = (
  line: string
): SmokeReportLine | undefined => {
  if (!line.startsWith(SMOKE_REPORT_PREFIX)) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(SMOKE_REPORT_PREFIX.length));
  } catch {
    throw new Error(`smoke report is not valid JSON: ${line}`);
  }
  if (!isSmokeReportLine(parsed)) {
    throw new Error(`smoke report has no boolean "ok" field: ${line}`);
  }
  return parsed;
};
