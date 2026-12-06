/**
 * Per-plugin key/value storage (backs the future plugin `storage` capability).
 *
 * Each plugin gets its own file at `<directory>/plugin-storage/<pluginId>.json`,
 * so plugins cannot read or clobber each other's data and a corrupt file only
 * affects its owner. Writes use the same atomic + debounced writer as the app
 * config.
 */
import path from "node:path";

import type { AtomicWriteDeps } from "./atomic";
import { StoreError } from "./errors";
import { createConsoleLogger } from "./logger";
import type { Logger } from "./logger";
import { assertPluginId, assertStorageKey } from "./paths";
import {
  backupInvalidFile,
  createJsonWriter,
  DEFAULT_DEBOUNCE_MS,
  readJsonFile,
} from "./persistence";
import type { JsonValue } from "./schema";

export const PLUGIN_STORAGE_DIRECTORY = "plugin-storage";

export interface PluginStorageOptions {
  /** App data directory; the storage root is created on first write. */
  directory: string;
  /** Plugin id; must match `/^[a-z0-9][a-z0-9._-]*$/i`. */
  pluginId: string;
  logger?: Logger;
  debounceMs?: number;
  writeDeps?: Partial<AtomicWriteDeps>;
}

export interface PluginStorage {
  readonly pluginId: string;
  readonly filePath: string;
  get: <T = JsonValue>(key: string) => T | undefined;
  set: <T>(key: string, value: T) => void;
  delete: (key: string) => boolean;
  all: () => Record<string, JsonValue>;
  clear: () => void;
  flush: () => Promise<void>;
  dispose: () => Promise<void>;
}

/** Values must survive a JSON round-trip; reject anything else at the door. */
const toJsonValue = (value: unknown): JsonValue => {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (error) {
    throw new StoreError(
      "invalid-value",
      "Plugin value is not JSON-serializable",
      {
        cause: error,
      }
    );
  }
  if (text === undefined) {
    throw new StoreError(
      "invalid-value",
      "Plugin value is not JSON-serializable"
    );
  }
  return JSON.parse(text) as JsonValue;
};

const isJsonObject = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const pluginStorageFilePath = (
  directory: string,
  pluginId: string
): string =>
  path.join(
    path.resolve(directory),
    PLUGIN_STORAGE_DIRECTORY,
    `${assertPluginId(pluginId)}.json`
  );

/**
 * Open (or create) a plugin's key/value storage. Resolves once its file has been
 * loaded; invalid content is backed up and the plugin starts empty.
 */
export const createPluginStorage = async (
  options: PluginStorageOptions
): Promise<PluginStorage> => {
  const pluginId = assertPluginId(options.pluginId);
  const filePath = pluginStorageFilePath(options.directory, pluginId);
  const logger =
    options.logger ?? createConsoleLogger(`@lounge/store/${pluginId}`);

  let entries: Record<string, JsonValue> = {};
  let disposed = false;

  const writer = createJsonWriter({
    filePath,
    debounceMs: options.debounceMs ?? DEFAULT_DEBOUNCE_MS,
    logger,
    writeDeps: options.writeDeps,
    getSnapshot: () => entries,
  });

  const loaded = await readJsonFile(filePath, { logger });
  if (loaded.status === "loaded" && isJsonObject(loaded.value)) {
    entries = loaded.value;
  } else if (loaded.status === "loaded") {
    try {
      const backupPath = await backupInvalidFile(filePath);
      logger.warn(`Invalid plugin storage in ${filePath}; reset`, {
        backupPath,
      });
    } catch (error) {
      logger.error(
        `Could not back up invalid plugin storage ${filePath}`,
        error
      );
    }
    writer.markDirty();
    await writer.flush();
  } else if (loaded.status === "corrupt") {
    writer.markDirty();
    await writer.flush();
  }

  const assertWritable = (): void => {
    if (disposed) {
      throw new StoreError(
        "disposed",
        `Cannot write to disposed storage for plugin "${pluginId}"`
      );
    }
  };

  return {
    pluginId,
    filePath,
    get: <T = JsonValue>(key: string): T | undefined => {
      const safeKey = assertStorageKey(key);
      if (!Object.hasOwn(entries, safeKey)) {
        return;
      }
      return entries[safeKey] as T;
    },
    set: <T>(key: string, value: T) => {
      assertWritable();
      const safeKey = assertStorageKey(key);
      entries = { ...entries, [safeKey]: toJsonValue(value) };
      writer.markDirty();
    },
    delete: (key: string) => {
      assertWritable();
      const safeKey = assertStorageKey(key);
      if (!Object.hasOwn(entries, safeKey)) {
        return false;
      }
      entries = Object.fromEntries(
        Object.entries(entries).filter(([entryKey]) => entryKey !== safeKey)
      );
      writer.markDirty();
      return true;
    },
    all: () => structuredClone(entries),
    clear: () => {
      assertWritable();
      entries = {};
      writer.markDirty();
    },
    flush: () => writer.flush(),
    dispose: async () => {
      if (disposed) {
        return;
      }
      disposed = true;
      await writer.dispose();
    },
  };
};
