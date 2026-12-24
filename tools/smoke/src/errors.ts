/**
 * Shared error helpers for the smoke-runner CLI.
 *
 * Two error shapes matter to the CLI: user mistakes (bad flags) print usage and
 * exit 2, everything else is a plain failure and exits 1.
 */

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Human-readable message for anything thrown, including non-Error values. */
export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
