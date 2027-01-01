/**
 * `@lounge/store` — config persistence for Lounge.
 *
 * Pure Node: no Electron import anywhere in this package, so the app injects
 * its userData directory and tests run against temp directories.
 */
export { writeFileAtomic, type AtomicWriteDeps } from "./atomic";
export {
  readDottedPath,
  splitDottedPath,
  writeDottedPath,
  type DottedPathProblem,
  type DottedPathSplit,
} from "./dotted-path";
export { StoreError, type StoreErrorCode } from "./errors";
export { toJsonValue } from "./json-value";
export {
  createConsoleLogger,
  createSilentLogger,
  type Logger,
  type LogLevel,
} from "./logger";
export {
  migrateConfig,
  type Migration,
  type MigrationContext,
  type Migrator,
  type PluginConfigStore,
  type VersionedConfig,
} from "./migrate";
export { assertPluginId, assertStorageKey } from "./paths";
export {
  createPluginStorage,
  pluginStorageFilePath,
  PLUGIN_STORAGE_DIRECTORY,
  type PluginStorage,
  type PluginStorageOptions,
} from "./plugin-storage";
export {
  appearanceSchema,
  CONFIG_VERSION,
  configSchema,
  createDefaultConfig,
  DEFAULT_CHECK_ON_START,
  DEFAULT_CUSTOM_THEME,
  DEFAULT_LANGUAGE,
  DEFAULT_MENU_AUTO_HIDE,
  DEFAULT_RESUME_ON_START,
  DEFAULT_THEME_MODE,
  DEFAULT_VOLUME,
  languageSchema,
  menuSchema,
  resumeSchema,
  THEME_MODE_VALUES,
  themeModePreferenceSchema,
  updatesSchema,
  windowStateSchema,
  type AppearanceConfig,
  type ConfigSchema,
  type JsonValue,
  type LoungeConfig,
  type MenuConfig,
  type ResumeConfig,
  type ThemeModePreference,
  type UpdatesConfig,
  type WindowState,
} from "./schema";
export {
  createConfigStore,
  type ConfigListener,
  type ConfigPath,
  type ConfigStore,
  type ConfigStoreOptions,
} from "./store";
