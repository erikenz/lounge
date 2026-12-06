/**
 * Small, total helpers for reading untrusted JSON.
 *
 * Network responses change shape without notice, so every read is defensive and
 * returns `null`/`""`/`[]` instead of throwing.
 */

/**
 * Structural JSON as delivered by `JSON.parse`.
 *
 * `undefined` is admitted in the object branch because TypeScript widens
 * optional properties of imported JSON fixtures to `T | undefined`; runtime
 * readers still treat every field as untrusted.
 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue | undefined };

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readString = (
  record: Record<string, unknown>,
  key: string
): string | null => {
  const value = record[key];
  return typeof value === "string" ? value : null;
};

export const readNumber = (
  record: Record<string, unknown>,
  key: string
): number | null => {
  const value = record[key];
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

export const readArray = (
  record: Record<string, unknown>,
  key: string
): readonly unknown[] => {
  const value = record[key];
  return Array.isArray(value) ? value : [];
};

export const readRecord = (value: unknown): Record<string, unknown> | null =>
  isRecord(value) ? value : null;

/**
 * Reads the text of a YouTube text node: either a plain string, `{simpleText}`
 * or `{runs: [{text}]}`. Returns `""` when the shape is unrecognised.
 */
export const readText = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  const record = readRecord(value);
  if (!record) {
    return "";
  }
  const simpleText = readString(record, "simpleText");
  if (simpleText !== null) {
    return simpleText;
  }
  return readArray(record, "runs")
    .map((run) => {
      const runRecord = readRecord(run);
      return runRecord ? (readString(runRecord, "text") ?? "") : "";
    })
    .join("");
};

/** Parses `"3:21"` / `"1:02:03"` clock text into seconds. */
export const parseClockDuration = (value: string | null): number | null => {
  if (!value) {
    return null;
  }
  const parts = value.split(":");
  if (parts.length < 2 || parts.length > 3) {
    return null;
  }
  let seconds = 0;
  for (const part of parts) {
    const parsed = Number(part);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return null;
    }
    seconds = seconds * 60 + parsed;
  }
  return seconds;
};
