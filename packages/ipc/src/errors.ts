import { z } from "zod";

/**
 * Every rejection the bridge can produce.
 *
 * The codes are the wire contract for failures: the main bridge never throws
 * across IPC, it answers with an {@link IpcResult} envelope carrying one of
 * these, and the preload API re-throws the same failure as an
 * {@link IpcBridgeError}. A rejection is therefore always structured and always
 * carries the channel it belongs to.
 */
export const ipcFailureCodeSchema = z.enum([
  "duplicate-channel",
  "handler-failed",
  "invalid-payload",
  "invalid-response",
  "transport",
  "unknown-channel",
  "wrong-direction",
]);

export type IpcFailureCode = z.infer<typeof ipcFailureCodeSchema>;

/** A structured rejection: never a bare string, never a silent drop. */
export const ipcFailureSchema = z.strictObject({
  channel: z.string(),
  code: ipcFailureCodeSchema,
  issues: z.array(z.string()).optional(),
  message: z.string(),
});

export type IpcFailure = z.infer<typeof ipcFailureSchema>;

/** The envelope every `invoke` answer and every `send` result is shaped as. */
export const ipcResultSchema = z.union([
  z.strictObject({ ok: z.literal(true), value: z.unknown() }),
  z.strictObject({ error: ipcFailureSchema, ok: z.literal(false) }),
]);

export interface IpcSuccess<TValue> {
  readonly ok: true;
  readonly value: TValue;
}

export interface IpcRejected {
  readonly ok: false;
  readonly error: IpcFailure;
}

export type IpcResult<TValue> = IpcSuccess<TValue> | IpcRejected;

/**
 * Builds a failure, omitting `issues` entirely when there are none so the
 * serialized envelope stays minimal.
 */
export const createFailure = (
  code: IpcFailureCode,
  channel: string,
  message: string,
  issues?: readonly string[]
): IpcFailure => {
  const failure: IpcFailure = { channel, code, message };

  return issues === undefined ? failure : { ...failure, issues: [...issues] };
};

/** Flattens zod issues into stable, human-readable strings. */
export const formatIssues = (error: z.ZodError): string[] =>
  error.issues.map((issue) => {
    const path = issue.path.map(String).join(".");

    return path.length === 0 ? issue.message : `${path}: ${issue.message}`;
  });

/** Narrows an unknown thrown value to a message without leaking a stray type. */
export const messageFromError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Thrown on the renderer/preload side when a bridge call is refused. Carries the
 * full {@link IpcFailure} so callers can branch on `error.failure.code` instead
 * of parsing messages.
 */
export class IpcBridgeError extends Error {
  override readonly name = "IpcBridgeError";
  readonly failure: IpcFailure;

  constructor(failure: IpcFailure) {
    super(failure.message, { cause: failure });
    this.failure = failure;
  }
}
