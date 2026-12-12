/**
 * THE resilience mechanism.
 *
 * YouTube's InnerTube responses nest the same renderer at different depths and
 * renames or re-wraps surrounding objects between releases. Every parser in this
 * package therefore located fields by key name deep inside the tree instead of
 * hardcoding response paths.
 */

import { isRecord } from "./json";
import type { UntrustedRecord } from "./json";

export type KeyMatcher = string | ((key: string) => boolean);

/** Guards against pathological recursion depth in adversarial/huge payloads. */
const MAX_DEPTH = 64;

const keyMatches = (matcher: KeyMatcher, key: string): boolean =>
  typeof matcher === "string" ? key === matcher : matcher(key);

/**
 * Whether a candidate is the match a caller of the single-result walkers is
 * looking for: `deepFind` accepts any value, `deepFindRecord` only records.
 */
type Accept = (value: unknown) => boolean;

/** One matched value, plus the flag that stops the traversal. */
interface FirstMatch {
  found: boolean;
  value: unknown;
}

/**
 * Collects every match into `found`, in depth-first document order: a key's
 * match is pushed before its subtree is walked. Iterates with `for...in` so a
 * traversal of a large InnerTube payload allocates nothing per node.
 */
const walkAll = (
  value: unknown,
  matcher: KeyMatcher,
  found: unknown[],
  depth: number
): void => {
  if (depth > MAX_DEPTH) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walkAll(item, matcher, found, depth + 1);
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  for (const key in value) {
    // `Object.entries` semantics: own enumerable keys only, so a tree that
    // carries inherited (or otherwise foreign) properties stays ignored.
    if (Object.hasOwn(value, key)) {
      const child = value[key];
      if (keyMatches(matcher, key)) {
        found.push(child);
      }
      walkAll(child, matcher, found, depth + 1);
    }
  }
};

/**
 * First match under `accept`, in the same document order `walkAll` produces,
 * except the traversal stops the moment it lands: the rest of the tree (often
 * most of a large payload) is never visited.
 */
const walkFirst = (
  value: unknown,
  matcher: KeyMatcher,
  accept: Accept,
  depth: number,
  result: FirstMatch
): void => {
  if (result.found || depth > MAX_DEPTH) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walkFirst(item, matcher, accept, depth + 1, result);
      if (result.found) {
        return;
      }
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  for (const key in value) {
    if (Object.hasOwn(value, key)) {
      const child = value[key];
      if (keyMatches(matcher, key) && accept(child)) {
        result.found = true;
        result.value = child;
        return;
      }
      walkFirst(child, matcher, accept, depth + 1, result);
      if (result.found) {
        return;
      }
    }
  }
};

/**
 * Returns every value stored under a matching key anywhere in the tree, in
 * depth-first document order. Never throws; returns `[]` when nothing matches.
 */
export const deepFindAll = (root: unknown, matcher: KeyMatcher): unknown[] => {
  const found: unknown[] = [];
  walkAll(root, matcher, found, 0);
  return found;
};

/** First match for `matcher`, or `undefined`. */
export const deepFind = (root: unknown, matcher: KeyMatcher) => {
  const result: FirstMatch = { found: false, value: undefined };
  walkFirst(root, matcher, () => true, 0, result);
  return result.value;
};

/** First match for `matcher` that is a plain object. */
export const deepFindRecord = (
  root: unknown,
  matcher: KeyMatcher
): UntrustedRecord | null => {
  const result: FirstMatch = { found: false, value: undefined };
  walkFirst(root, matcher, isRecord, 0, result);
  return result.found && isRecord(result.value) ? result.value : null;
};
