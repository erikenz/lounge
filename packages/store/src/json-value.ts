/**
 * JSON round-trip guard, shared with `@lounge/plugin-kit`.
 *
 * Config values are persisted as JSON, so a value with no JSON copy (a function,
 * `undefined`, a cycle) would silently disappear on the next save. Both packages
 * reject it at the door; the test for "has a JSON copy" is the same, so it lives
 * here once and each package throws its own error type around it.
 */
import type { JsonValue } from "./schema";

/** The plain-JSON copy of `value`, or `undefined` when it has none. */
export const toJsonValue = (value: unknown): JsonValue | undefined => {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    return undefined;
  }
  return text === undefined ? undefined : (JSON.parse(text) as JsonValue);
};
