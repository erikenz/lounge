/**
 * Logging seam.
 *
 * The package never imports `electron` and never owns a logger: the app injects
 * one. A console-backed logger is the default so corruption warnings are
 * visible in the main-process console out of the box.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  debug: (message: string, detail?: unknown) => void;
  info: (message: string, detail?: unknown) => void;
  warn: (message: string, detail?: unknown) => void;
  error: (message: string, detail?: unknown) => void;
}

/** Console logger tagged with a scope, mirroring the app's log format. */
export const createConsoleLogger = (scope = "@lounge/store"): Logger => {
  const tag = `[${scope}]`;

  // A literal format string keeps the message text from ever being interpreted
  // as a printf-style directive.
  const log = (level: LogLevel, message: string, detail?: unknown): void => {
    const line = `${tag} ${message}`;
    if (detail === undefined) {
      console[level](line);
      return;
    }
    console[level]("%s", line, detail);
  };

  return {
    debug: (message, detail) => {
      log("debug", message, detail);
    },
    info: (message, detail) => {
      log("info", message, detail);
    },
    warn: (message, detail) => {
      log("warn", message, detail);
    },
    error: (message, detail) => {
      log("error", message, detail);
    },
  };
};

const noop = (): void => {
  // Intentionally empty: the silent logger discards every record.
};

/** Discards everything; useful for tests and for the app's quiet mode. */
export const createSilentLogger = (): Logger => ({
  debug: noop,
  error: noop,
  info: noop,
  warn: noop,
});
