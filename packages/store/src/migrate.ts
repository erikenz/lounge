/**
 * Per-plugin config migrations.
 *
 * Each plugin owns its own migration table and calls `migrateConfig` during its
 * own startup. There is deliberately no central list of plugin migrations: a
 * plugin's schema and its history live together and can be added, removed or
 * rewritten without touching this package or the app.
 *
 * A plugin config is versioned by convention: an object with an integer
 * `version` field. `migrations[from]` upgrades exactly one version and must
 * return a config whose version is `from + 1`.
 */
import type { ZodType } from "zod";

import type { ConfigRecord } from "./dotted-path";
import { StoreError } from "./errors";
import { createConsoleLogger } from "./logger";
import type { Logger } from "./logger";
import type { JsonValue } from "./schema";

export type VersionedConfig = { version: number } & ConfigRecord;

export interface MigrationContext {
  pluginId: string;
  fromVersion: number;
  toVersion: number;
  logger: Logger;
}

export type Migration = (
  old: VersionedConfig,
  ctx: MigrationContext
) => VersionedConfig;

/** Keyed by the version the migration upgrades FROM. */
export type Migrator = Record<number, Migration>;

/** The slice of the config store migrations need. */
export interface PluginConfigStore {
  getPluginConfig: (pluginId: string) => JsonValue | undefined;
  setPluginConfig: <T>(pluginId: string, value: T, schema?: ZodType<T>) => T;
}

const isVersionedConfig = (value: unknown): value is VersionedConfig =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  "version" in value &&
  typeof value.version === "number" &&
  Number.isInteger(value.version) &&
  value.version >= 1;

const latestVersion = (migrations: Migrator): number => {
  const fromVersions = Object.keys(migrations)
    .map(Number)
    .filter(Number.isInteger);
  return fromVersions.length === 0 ? 1 : Math.max(...fromVersions) + 1;
};

/**
 * Upgrade a plugin's stored config to the newest version this plugin knows.
 *
 * Returns `undefined` when the plugin has no config yet. Throws (never silently
 * discards data) when the stored config is unversioned, written by a newer app
 * version, or its migration chain has a gap.
 */
export const migrateConfig = (
  store: PluginConfigStore,
  pluginId: string,
  migrations: Migrator,
  options: { logger?: Logger } = {}
): VersionedConfig | undefined => {
  const logger = options.logger ?? createConsoleLogger("@lounge/store");
  const raw = store.getPluginConfig(pluginId);

  if (raw === undefined) {
    return undefined;
  }
  if (!isVersionedConfig(raw)) {
    throw new StoreError(
      "migration-failed",
      `Config for plugin "${pluginId}" has no valid version field`
    );
  }

  const target = latestVersion(migrations);
  if (raw.version > target) {
    throw new StoreError(
      "unsupported-version",
      `Config for plugin "${pluginId}" is v${raw.version}, newer than supported v${target}`
    );
  }

  let current: VersionedConfig = raw;
  while (current.version < target) {
    const migration = migrations[current.version];
    if (migration === undefined) {
      throw new StoreError(
        "migration-gap",
        `No migration registered from v${current.version} for plugin "${pluginId}"`
      );
    }

    const ctx: MigrationContext = {
      pluginId,
      fromVersion: current.version,
      toVersion: current.version + 1,
      logger,
    };
    const next = migration(structuredClone(current), ctx);
    if (!isVersionedConfig(next) || next.version !== current.version + 1) {
      throw new StoreError(
        "migration-failed",
        `Migration from v${current.version} for plugin "${pluginId}" must return v${current.version + 1}`
      );
    }
    current = next;
  }

  if (current.version !== raw.version) {
    logger.info(`Migrated plugin "${pluginId}" config`, {
      fromVersion: raw.version,
      toVersion: current.version,
    });
    store.setPluginConfig(pluginId, current);
  }

  return current;
};
