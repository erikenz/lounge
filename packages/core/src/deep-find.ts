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

const walk = (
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
      walk(item, matcher, found, depth + 1);
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (keyMatches(matcher, key)) {
      found.push(child);
    }
    walk(child, matcher, found, depth + 1);
  }
};

/**
 * Returns every value stored under a matching key anywhere in the tree, in
 * depth-first document order. Never throws; returns `[]` when nothing matches.
 */
export const deepFindAll = (root: unknown, matcher: KeyMatcher): unknown[] => {
  const found: unknown[] = [];
  walk(root, matcher, found, 0);
  return found;
};

/** First match for `matcher`, or `undefined`. */
export const deepFind = (root: unknown, matcher: KeyMatcher): unknown =>
  deepFindAll(root, matcher).at(0);

/** First match for `matcher` that is a plain object. */
export const deepFindRecord = (
  root: unknown,
  matcher: KeyMatcher
): UntrustedRecord | null => {
  for (const match of deepFindAll(root, matcher)) {
    if (isRecord(match)) {
      return match;
    }
  }
  return null;
};
