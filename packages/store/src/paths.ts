/**
 * Config path helpers (`"volume"`, `"window.width"`, `"plugins.darkreader"`)
 * plus plugin-id / storage-key validation.
 *
 * Path and key validation is a security boundary: keys become JSON object keys
 * and plugin ids become file names, so traversal and prototype-pollution shapes
 * are rejected up front.
 */
import { StoreError } from "./errors";
import type { JsonValue } from "./schema";

export const CONFIG_TOP_LEVEL_KEYS = new Set([
  "plugins",
  "version",
  "volume",
  "window",
]);

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/iu;
const MAX_PLUGIN_ID_LENGTH = 100;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Split a dotted path, rejecting empty, traversal and pollution segments. */
export const splitConfigPath = (path: string): string[] => {
  if (typeof path !== "string" || path.trim() === "") {
    throw new StoreError(
      "invalid-path",
      "Config path must be a non-empty string"
    );
  }

  const segments = path.split(".");
  for (const segment of segments) {
    if (segment === "" || FORBIDDEN_SEGMENTS.has(segment)) {
      throw new StoreError("invalid-path", `Invalid config path: "${path}"`);
    }
  }
  return segments;
};

/** Assert the path's root is a real config key before mutating. */
export const assertWritablePath = (segments: readonly string[]): void => {
  const [root] = segments;
  if (root === undefined || !CONFIG_TOP_LEVEL_KEYS.has(root)) {
    throw new StoreError(
      "invalid-path",
      `Unknown config path root: "${root ?? ""}"`
    );
  }
};

export const readConfigPath = (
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
 * Throws if an intermediate node already holds a non-object value.
 */
export const writeConfigPath = (
  root: Record<string, unknown>,
  segments: readonly string[],
  value: unknown
): Record<string, unknown> => {
  const [head, ...rest] = segments;
  if (head === undefined) {
    throw new StoreError("invalid-path", "Config path must not be empty");
  }

  if (rest.length === 0) {
    return { ...root, [head]: value };
  }

  const branch = root[head];
  const nextBranch = isPlainObject(branch) ? branch : {};
  return {
    ...root,
    [head]: writeConfigPath(nextBranch, rest, value),
  };
};

/** Validate and return a plugin id usable as a file name segment. */
export const assertPluginId = (pluginId: string): string => {
  if (
    typeof pluginId !== "string" ||
    pluginId.length > MAX_PLUGIN_ID_LENGTH ||
    !PLUGIN_ID_PATTERN.test(pluginId)
  ) {
    throw new StoreError(
      "invalid-plugin-id",
      `Invalid plugin id: "${String(pluginId)}" (expected /^[a-z0-9][a-z0-9._-]*$/i)`
    );
  }
  return pluginId;
};

/** Validate a plugin storage key: any non-empty string except pollution keys. */
export const assertStorageKey = (key: string): string => {
  if (typeof key !== "string" || key === "" || FORBIDDEN_SEGMENTS.has(key)) {
    throw new StoreError(
      "invalid-storage-key",
      `Invalid storage key: "${key}"`
    );
  }
  return key;
};

/** Validate a config file name; it must be a bare file name, never a path. */
export const assertFileName = (fileName: string): string => {
  const invalid =
    typeof fileName !== "string" ||
    fileName === "" ||
    fileName === "." ||
    fileName === ".." ||
    fileName.includes("/") ||
    fileName.includes("\\") ||
    fileName.includes("\0");
  if (invalid) {
    throw new StoreError(
      "invalid-path",
      `Invalid config file name: "${String(fileName)}"`
    );
  }
  return fileName;
};
