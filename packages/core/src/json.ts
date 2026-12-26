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

/**
 * One parsed-but-untrusted record: a plain object whose values are still
 * `unknown` because nothing has narrowed them yet.
 *
 * Spelled once, and named, so the parsers can take "one response record" as a
 * parameter without restating the shape — and so the `unknown` value type is
 * visible as the deliberate contract it is rather than an accident at each seam.
 */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- `unknown` IS the contract: this is the untrusted-payload record every parser narrows from.
export type UntrustedRecord = Record<string, unknown>;

export const isRecord = (value: unknown): value is UntrustedRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readString = (
  record: UntrustedRecord,
  key: string
): string | null => {
  const value = record[key];
  return typeof value === "string" ? value : null;
};

export const readNumber = (
  record: UntrustedRecord,
  key: string
): number | null => {
  const value = record[key];
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    // `Number("")` is `0`: a blank string is a missing value, not a zero.
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

export const readArray = (
  record: UntrustedRecord,
  key: string
): readonly unknown[] => {
  const value = record[key];
  return Array.isArray(value) ? value : [];
};

export const readRecord = (value: unknown): UntrustedRecord | null =>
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

/** One clock part: digits only, so `"1:"` and `"1: 2"` are junk. */
const CLOCK_PART = /^\d+$/u;

/**
 * Longest plausible clock duration, in seconds (one day). Anything past this
 * is junk input rather than a track length; the branch is declared width
 * 32-bit in MPRIS metadata, so an absurd value would overflow there.
 */
const MAX_CLOCK_DURATION_SECONDS = 86_400;

/**
 * Parses `"3:21"` / `"1:02:03"` clock text into seconds.
 *
 * Every part must be digits: `Number("")` is `0`, so accepting loosely parsed
 * parts would turn `"1:"` into 60.
 */
export const parseClockDuration = (value: string | null): number | null => {
  if (value === null || value === "") {
    return null;
  }
  const parts = value.split(":");
  if (parts.length < 2 || parts.length > 3) {
    return null;
  }
  let seconds = 0;
  for (const part of parts) {
    if (!CLOCK_PART.test(part)) {
      return null;
    }
    seconds = seconds * 60 + Number(part);
  }
  return seconds > MAX_CLOCK_DURATION_SECONDS ? null : seconds;
};

/**
 * Absolute URL for an asset URL YouTube sends protocol-relative.
 *
 * `//i.ytimg.com/...` loads in a page but is not an absolute URL, so the wire
 * contract rejects it and the snapshot carrying it is never delivered.
 * Normalising at parse time keeps the failure out of the boundary adapter.
 */
export const normalizeUrl = (value: string): string =>
  value.startsWith("//") ? `https:${value}` : value;
