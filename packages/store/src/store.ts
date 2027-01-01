/**
 * Config store factory.
 *
 * One JSON document per app in an injected directory (the Electron main process
 * passes `app.getPath("userData")`; tests pass a temp directory). No Electron
 * import lives here, so the store is fully unit-testable.
 */
import path from "node:path";

import type { z } from "zod";

import type { AtomicWriteDeps } from "./atomic";
import { StoreError } from "./errors";
import { toJsonValue } from "./json-value";
import { createConsoleLogger } from "./logger";
import type { Logger } from "./logger";
import {
  assertFileName,
  assertPluginId,
  assertWritablePath,
  readConfigPath,
  splitConfigPath,
  writeConfigPath,
} from "./paths";
import {
  backupInvalidFile,
  createJsonWriter,
  DEFAULT_DEBOUNCE_MS,
  readJsonFile,
} from "./persistence";
import type { JsonWriter } from "./persistence";
import { configSchema, createDefaultConfig } from "./schema";
import type {
  AppearanceConfig,
  ConfigSchema,
  JsonValue,
  LoungeConfig,
  MenuConfig,
  ResumeConfig,
  ThemeModePreference,
  UpdatesConfig,
  WindowState,
} from "./schema";

/** Compiled-time allow-list of readable/writable config paths. */
export type ConfigPath =
  | "appearance"
  | "appearance.customTheme"
  | "appearance.mode"
  | "language"
  | "menu"
  | "menu.autoHide"
  | "plugins"
  | "resume"
  | "resume.enabled"
  | "resume.lastUrl"
  | "updates"
  | "updates.checkOnStart"
  | "version"
  | "volume"
  | "window"
  | `plugins.${string}`
  | `window.${keyof WindowState}`;

type PathValue<P extends ConfigPath> = P extends `window.${infer K}`
  ? K extends keyof WindowState
    ? WindowState[K]
    : never
  : P extends `plugins.${string}`
    ? JsonValue
    : P extends "window"
      ? WindowState
      : P extends "appearance"
        ? AppearanceConfig
        : P extends "appearance.customTheme"
          ? boolean
          : P extends "appearance.mode"
            ? ThemeModePreference
            : P extends "updates"
              ? UpdatesConfig
              : P extends "updates.checkOnStart"
                ? boolean
                : P extends "menu"
                  ? MenuConfig
                  : P extends "menu.autoHide"
                    ? boolean
                    : P extends "resume"
                      ? ResumeConfig
                      : P extends "resume.enabled"
                        ? boolean
                        : P extends "resume.lastUrl"
                          ? string
                          : P extends "language"
                            ? string
                            : P extends "volume" | "version"
                              ? number
                              : P extends "plugins"
                                ? Record<string, JsonValue>
                                : never;

export interface ConfigStoreOptions {
  /** Directory holding the config file; created on first write. */
  directory: string;
  /** Bare file name, e.g. `"config.json"`. */
  fileName: string;
  /** Root schema override; defaults to `configSchema`. */
  schema?: ConfigSchema;
  logger?: Logger;
  /** Coalescing window for writes; defaults to 50ms. */
  debounceMs?: number;
  /** Test seam for atomic-write behavior. */
  writeDeps?: Partial<AtomicWriteDeps>;
}

/** Notified once per real config mutation, with no change detail. */
export type ConfigListener = () => void;

export interface ConfigStore {
  readonly directory: string;
  readonly filePath: string;
  get: <P extends ConfigPath>(path: P) => PathValue<P> | undefined;
  set: <P extends ConfigPath>(path: P, value: PathValue<P>) => void;
  /**
   * Notified after every commit that actually changed the document; a write
   * that lands on the value already stored is not a mutation and stays silent.
   *
   * The listener receives no payload: it re-reads whatever slice it cares
   * about, which keeps this seam usable for namespaces the store does not
   * interpret (a plugin id, a window path). Synchronous, like the state store.
   */
  subscribe: (listener: ConfigListener) => () => void;
  getPluginConfig: (pluginId: string) => JsonValue | undefined;
  setPluginConfig: <T>(pluginId: string, value: T, schema?: z.ZodType<T>) => T;
  /** Snapshot of the whole config (a defensive clone). */
  all: () => LoungeConfig;
  /** Persist pending changes immediately, after earlier queued writes. */
  flush: () => Promise<void>;
  /** Save pending changes and stop accepting mutations. */
  dispose: () => Promise<void>;
}

const clone = <T>(value: T): T => structuredClone(value);

/**
 * Open (or create) a config store. Resolves once the file has been loaded and
 * validated; a missing file yields defaults, an invalid one is backed up.
 */
export const createConfigStore = async (
  options: ConfigStoreOptions
): Promise<ConfigStore> => {
  const directory = path.resolve(options.directory);
  const fileName = assertFileName(options.fileName);
  const filePath = path.join(directory, fileName);
  const schema = options.schema ?? configSchema;
  const logger = options.logger ?? createConsoleLogger("@lounge/store");

  // Seed from the schema itself so a custom schema's defaults and coercion
  // apply on first launch, not just on load.
  const createInitialConfig = (): LoungeConfig => {
    const parsed = schema.safeParse({});
    return parsed.success ? parsed.data : createDefaultConfig();
  };

  let config = createInitialConfig();
  let disposed = false;

  const writer: JsonWriter = createJsonWriter({
    filePath,
    debounceMs: options.debounceMs ?? DEFAULT_DEBOUNCE_MS,
    logger,
    writeDeps: options.writeDeps,
    getSnapshot: () => config,
  });

  const recoverFromInvalidFile = async (
    reason: string,
    detail: unknown
  ): Promise<void> => {
    try {
      const backupPath = await backupInvalidFile(filePath);
      logger.warn(`Invalid config in ${filePath}; starting from defaults`, {
        backupPath,
        detail,
        reason,
      });
    } catch (error) {
      logger.error(`Could not back up invalid config ${filePath}`, {
        detail,
        error,
        reason,
      });
    }
    writer.markDirty();
    await writer.flush();
  };

  const loaded = await readJsonFile(filePath, { logger });
  if (loaded.status === "loaded") {
    const parsed = schema.safeParse(loaded.value);
    if (parsed.success) {
      config = parsed.data;
    } else {
      await recoverFromInvalidFile("schema validation failed", parsed.error);
    }
  } else if (loaded.status === "corrupt") {
    // `readJsonFile` already backed the file up; persist a fresh document so the
    // next launch does not hit the same corrupt file again.
    writer.markDirty();
    await writer.flush();
  }

  const listeners = new Set<ConfigListener>();

  /**
   * Whether `parsed` differs from what is stored, as JSON text.
   *
   * Both documents come out of the same schema and the same clone-then-write
   * pipeline, so equal values serialise with equal key order; the text compare
   * is exact for the shapes this store persists. It runs once per write, and
   * writes are user-settings-shaped, not per-frame work.
   */
  const documentChanged = (parsed: LoungeConfig): boolean =>
    JSON.stringify(parsed) !== JSON.stringify(config);

  const notifyListeners = (): void => {
    // Copy first, like the state store: a listener may subscribe or unsubscribe
    // during notification without corrupting the iteration.
    for (const listener of new Set(listeners)) {
      try {
        listener();
      } catch (error) {
        // The commit is already done, so the loop continues: one throwing
        // subscriber must never starve the others of config changes.
        logger.error("config listener failed", { error });
      }
    }
  };

  const commit = (candidate: unknown): void => {
    const parsed = schema.safeParse(candidate);
    if (!parsed.success) {
      throw new StoreError(
        "invalid-config",
        `Config update failed validation for ${filePath}`,
        { cause: parsed.error }
      );
    }
    // A write that lands on the value already stored changes nothing: no dirty
    // flag, no save, and no notification, so subscribers see real mutations.
    if (!documentChanged(parsed.data)) {
      return;
    }
    config = parsed.data;
    writer.markDirty();
    notifyListeners();
  };

  const setValue = (configPath: string, value: unknown): void => {
    if (disposed) {
      throw new StoreError(
        "disposed",
        "Cannot write to a disposed config store"
      );
    }
    const segments = splitConfigPath(configPath);
    assertWritablePath(segments);
    const candidate = writeConfigPath(clone(config), segments, value);
    commit(candidate);
  };

  const getValue = (configPath: string): JsonValue | undefined => {
    const segments = splitConfigPath(configPath);
    assertWritablePath(segments);
    return readConfigPath(config, segments);
  };

  const getPluginConfig = (pluginId: string): JsonValue | undefined => {
    const id = assertPluginId(pluginId);
    // The root schema keeps `plugins` opaque, so a read hands back the plain-JSON
    // copy of whatever its owner stored (or `undefined` when it has no JSON copy).
    return toJsonValue(config.plugins[id]);
  };

  const setPluginConfig = <T>(
    pluginId: string,
    value: T,
    pluginSchema?: z.ZodType<T>
  ): T => {
    const id = assertPluginId(pluginId);
    if (disposed) {
      throw new StoreError(
        "disposed",
        "Cannot write to a disposed config store"
      );
    }

    let next = value;
    if (pluginSchema) {
      const parsed = pluginSchema.safeParse(value);
      if (!parsed.success) {
        throw new StoreError(
          "invalid-config",
          `Invalid config for plugin "${id}"`,
          { cause: parsed.error }
        );
      }
      next = parsed.data;
    }

    commit({
      ...clone(config),
      plugins: { ...config.plugins, [id]: clone(next) },
    });
    return next;
  };

  return {
    directory,
    filePath,
    get: <P extends ConfigPath>(configPath: P) =>
      getValue(configPath) as PathValue<P> | undefined,
    set: <P extends ConfigPath>(configPath: P, value: PathValue<P>) => {
      setValue(configPath, value);
    },
    subscribe: (listener: ConfigListener): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getPluginConfig,
    setPluginConfig,
    all: () => clone(config),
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
