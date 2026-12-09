/**
 * Dotted-path primitives, shared with `@lounge/plugin-kit`.
 *
 * Both packages address nested JSON by dotted path and must reject the same
 * shapes (empty segments, prototype-pollution segments), so the walking lives
 * here once. Each package keeps its own error type at the call site
 * (`StoreError` / `PluginKitError`), because the wording is user-visible in logs.
 */

import type { JsonValue } from "./schema";

/**
 * One config record holding values nothing has narrowed yet.
 *
 * Spelled once, and named, so the dotted-path helpers, the migrator and the
 * store take "one config record" as a parameter without restating the shape —
 * and so the `unknown` value type reads as the deliberate contract it is (each
 * owner narrows its own slice) rather than an accident at every seam.
 */
// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- `unknown` IS the contract: a config record's values are narrowed by the plugin that owns them.
export type ConfigRecord = Record<string, unknown>;

/** Segments that would let a path write through the prototype chain. */
export const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export const isPlainObject = (value: unknown): value is ConfigRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Why a dotted path is unusable. */
export type DottedPathProblem = "empty" | "invalid";

/** The outcome of {@link splitDottedPath}; callers raise their own error. */
export type DottedPathSplit =
  | { readonly ok: true; readonly segments: readonly string[] }
  | { readonly ok: false; readonly problem: DottedPathProblem };

/** Split a dotted path, rejecting empty and pollution segments. */
export const splitDottedPath = (path: unknown): DottedPathSplit => {
  if (typeof path !== "string" || path.trim() === "") {
    return { ok: false, problem: "empty" };
  }
  const segments = path.split(".");
  for (const segment of segments) {
    if (segment === "" || FORBIDDEN_SEGMENTS.has(segment)) {
      return { ok: false, problem: "invalid" };
    }
  }
  return { ok: true, segments };
};

/** Read a nested value; `undefined` for a missing branch. */
export const readDottedPath = (
  root: unknown,
  segments: readonly string[]
): JsonValue | undefined => {
  let cursor: unknown = root;
  for (const segment of segments) {
    if (!isPlainObject(cursor) || !Object.hasOwn(cursor, segment)) {
      return undefined;
    }
    cursor = cursor[segment];
  }
  return cursor as JsonValue | undefined;
};

/**
 * Immutably set a value at a dotted path, creating intermediate objects.
 *
 * `segments` is expected to be non-empty: callers split the path (and reject an
 * empty one) before getting here. A path holding a non-object branch is replaced
 * by a fresh object, never traversed.
 */
export const writeDottedPath = (
  root: ConfigRecord,
  segments: readonly string[],
  value: unknown
): ConfigRecord => {
  const head = segments.at(0);
  if (head === undefined) {
    return root;
  }
  const rest = segments.slice(1);
  if (rest.length === 0) {
    return { ...root, [head]: value };
  }
  const branch = root[head];
  return {
    ...root,
    [head]: writeDottedPath(isPlainObject(branch) ? branch : {}, rest, value),
  };
};
