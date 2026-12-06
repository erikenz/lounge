/**
 * Typed errors raised by `@lounge/store`.
 *
 * Every failure path carries a machine-readable `code` so callers (and tests)
 * can branch without matching on message text.
 */
export type StoreErrorCode =
  | "disposed"
  | "invalid-config"
  | "invalid-path"
  | "invalid-plugin-id"
  | "invalid-storage-key"
  | "invalid-value"
  | "migration-failed"
  | "migration-gap"
  | "read-failed"
  | "unsupported-version"
  | "write-failed";

export class StoreError extends Error {
  readonly code: StoreErrorCode;

  constructor(
    code: StoreErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "StoreError";
    this.code = code;
  }
}

/** Narrow an unknown thrown value to its filesystem error code, if any. */
export const errorCode = (error: unknown): string | undefined => {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error as { code?: unknown };
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
};

/** True for a Node `ENOENT` filesystem error. */
export const isNotFoundError = (error: unknown): boolean =>
  errorCode(error) === "ENOENT";
