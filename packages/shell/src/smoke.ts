/**
 * The `LOUNGE_SMOKE` smoke protocol, computed.
 *
 * Smoke is the launch verification agents and CI can run unattended: the app
 * starts, the music window's document finishes loading, a bounded grace window
 * collects errors, and the process prints one JSON line and exits with the
 * verdict as its status code. No sign-in and no playback are required — the
 * run asserts shell-level health (the window loads, the renderer stays alive,
 * the main process holds no unhandled error), not music.
 *
 * This file is the pure half: it collects events and computes the report. The
 * Electron half (listeners, timers, `app.exit`) is the small glue in
 * `index.ts`, so the whole surface stays assertable without a browser process.
 *
 * The report line format is a contract with `@lounge/smoke-runner`
 * (`tools/smoke`), which parses it from stdout: one line, `SMOKE_REPORT_PREFIX`
 * followed by JSON, written last thing before exit.
 */

export interface SmokeReport {
  /** Loaded, no renderer crash, no unhandled main-process error. */
  readonly ok: boolean;
  readonly loaded: boolean;
  /** Milliseconds from run start until the first `did-finish-load`. */
  readonly loadedAtMs: number | null;
  readonly mainErrors: readonly string[];
  /**
   * Error-level console messages from the renderer, as data rather than
   * verdict: the YouTube Music page owns most of its own scripts, so a page
   * error is not attributable to a change the way a crash or a main error is.
   * Consumers who need to assert on page health read these.
   */
  readonly rendererErrors: readonly string[];
  readonly rendererCrashes: readonly string[];
}

export interface SmokeConsoleMessage {
  readonly level: "debug" | "error" | "info" | "warning";
  readonly lineNumber: number;
  readonly message: string;
  readonly sourceUrl: string;
}

export interface SmokeRun {
  noteLoaded: () => void;
  noteRendererConsole: (message: SmokeConsoleMessage) => void;
  noteRendererGone: (reason: string) => void;
  noteMainError: (error: unknown) => void;
  report: () => SmokeReport;
}

/**
 * After `did-finish-load`, how long the run keeps collecting before it prints
 * the verdict: the preload, the plugin runtime and the settings dialog (when
 * `LOUNGE_SETTINGS=1`) all act within this window.
 */
export const SMOKE_GRACE_MS = 5000;

/** Overall cap: a page load that never finishes still produces a verdict. */
export const SMOKE_DEADLINE_MS = 60_000;

/**
 * Report line prefix on stdout. Must match the consumer in
 * `tools/smoke/src/report-line.ts`; the two live in different packages on
 * purpose (the runner must never import app sources), so the pairing is
 * asserted by the runner's tests and documented in `docs/agents/testing.md`.
 */
export const SMOKE_REPORT_PREFIX = "[lounge-smoke] ";

export const describeConsoleMessage = (message: SmokeConsoleMessage): string =>
  `${message.message} (${message.sourceUrl}:${message.lineNumber})`;

export const describeMainError = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

export const createSmokeRun = (now: () => number = Date.now): SmokeRun => {
  const startedAt = now();
  const mainErrors: string[] = [];
  const rendererErrors: string[] = [];
  const rendererCrashes: string[] = [];
  let loadedAt: number | undefined;

  return {
    // First load wins: a reload (or a second document, e.g. after sign-in)
    // must not move the load time the report reports.
    noteLoaded: () => {
      loadedAt ??= now();
    },
    noteRendererConsole: (message) => {
      if (message.level !== "error") {
        return;
      }
      rendererErrors.push(describeConsoleMessage(message));
    },
    noteRendererGone: (reason) => {
      rendererCrashes.push(reason);
    },
    noteMainError: (error) => {
      mainErrors.push(describeMainError(error));
    },
    report: () => {
      const loaded = loadedAt !== undefined;
      return {
        ok: loaded && rendererCrashes.length === 0 && mainErrors.length === 0,
        loaded,
        loadedAtMs: loadedAt === undefined ? null : loadedAt - startedAt,
        mainErrors,
        rendererErrors,
        rendererCrashes,
      };
    },
  };
};
