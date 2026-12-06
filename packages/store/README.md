# @lounge/store

Config persistence for Lounge. Pure Node — no Electron import anywhere, so the main process passes `app.getPath("userData")` and tests pass a temp directory.

- **One JSON document per file, zod-validated on every load.**
- **Atomic writes**: temp file in the same directory, `fsync`, then `rename` (with a brief retry for the Windows `EPERM`/`EBUSY`/`EACCES`/`EEXIST` cases).
- **Debounced saves** (50ms by default) coalesced through a per-instance write queue, plus explicit `flush()` and a save on `dispose()`.
- **Corruption is never destructive**: an unreadable or schema-invalid file is copied to `<name>.corrupt-<timestamp>.bak` before defaults are written.
- **No `electron` import and no logger ownership**: the app injects a `Logger`.

`zod` is pinned to the latest stable release at the time of writing: **4.6.7**.

## App config

```ts
import { createConfigStore } from "@lounge/store";

const store = await createConfigStore({
  directory: app.getPath("userData"),
  fileName: "config.json",
  logger, // optional; defaults to a console logger
});

store.get("volume"); // 0.8
store.set("volume", 0.35);
store.set("window", { x: 40, y: 40, width: 1280, height: 800 });
store.get("window.width"); // 1280

await store.flush(); // writes now
await store.dispose(); // final save; further writes throw
```

The factory is async: it resolves only after the file has been loaded and validated, so the in-memory state is always the real state.

### File format

```jsonc
{
  "version": 1, // schema version of the FILE
  "window": { "x": 40, "y": 40, "width": 1280, "height": 800 },
  "volume": 0.35,
  "plugins": { "darkreader": { "version": 1, "mode": "dynamic" } },
}
```

`version` is informational for v1 (there is no file-level migration table). `plugins` is an opaque bag: this package never validates another owner's keys.

### API

```ts
createConfigStore(options: ConfigStoreOptions): Promise<ConfigStore>

interface ConfigStoreOptions {
  directory: string;
  fileName: string;
  schema?: ConfigSchema;   // configSchema.extend({...})
  logger?: Logger;
  debounceMs?: number;     // default 50
  writeDeps?: Partial<AtomicWriteDeps>; // test seam
}

interface ConfigStore {
  readonly directory: string;
  readonly filePath: string;
  get<P extends ConfigPath>(path: P): PathValue<P> | undefined;
  set<P extends ConfigPath>(path: P, value: PathValue<P>): void;
  getPluginConfig<T = JsonValue>(pluginId: string): T | undefined;
  setPluginConfig<T>(pluginId: string, value: T, schema?: ZodType<T>): T;
  all(): LoungeConfig;            // defensive clone
  flush(): Promise<void>;
  dispose(): Promise<void>;
}
```

Paths are dotted: `"volume"`, `"window.width"`, `"plugins.<id>"`. Every write is re-validated against the root schema, so an invalid `set` throws `StoreError` with code `"invalid-config"` and leaves the previous state intact. Reads and snapshots return clones; mutating them cannot corrupt the store.

## Plugin configs and migrations

Plugin config lives under `plugins[<id>]` and is validated lazily by its owner:

```ts
const schema = z.object({
  version: z.literal(1),
  mode: z.enum(["static", "dynamic"]),
});
const config = store.getPluginConfig("darkreader");
store.setPluginConfig("darkreader", schema.parse(config ?? {}), schema);
```

A plugin config is versioned by convention: an object with an integer `version`.

**Each plugin owns its own migrations.** There is deliberately no central migration graveyard in this package or in the app: a plugin's history ships with the plugin, and adding or deleting a plugin never touches a central table.

```ts
import { migrateConfig, type Migrator } from "@lounge/store";

const migrations: Migrator = {
  // keyed by the version being upgraded FROM; must return version + 1
  1: (old, ctx) => ({
    ...old,
    mode: old.mode === "dark" ? "dynamic" : old.mode,
    version: 2,
  }),
};

migrateConfig(store, "darkreader", migrations, { logger });
```

`migrateConfig` refuses rather than drops data:

| Situation                                    | `StoreError.code`     |
| -------------------------------------------- | --------------------- |
| config written by a newer app/plugin version | `unsupported-version` |
| migration chain has a gap                    | `migration-gap`       |
| no integer `version` field                   | `migration-failed`    |
| migration returned the wrong version         | `migration-failed`    |

It returns `undefined` when the plugin has no config yet, and writes the result through `setPluginConfig` when anything changed.

## Plugin storage (KV)

For the future plugin `storage` capability, each plugin gets an isolated JSON file at `<directory>/plugin-storage/<pluginId>.json`:

```ts
const storage = await createPluginStorage({
  directory: app.getPath("userData"),
  pluginId: "darkreader",
});

storage.set("recentThemes", ["midnight", "sepia"]);
storage.get<string[]>("recentThemes");
storage.delete("recentThemes");
storage.all();
storage.clear();
await storage.flush();
await storage.dispose();
```

`pluginId` must match `/^[a-z0-9][a-z0-9._-]*$/i` (it becomes a file name) and keys `__proto__`, `constructor`, `prototype` are rejected. Values must survive a JSON round-trip; anything else throws `invalid-value` at `set` time.

## Exports

```ts
// store
createConfigStore, ConfigStore, ConfigStoreOptions, ConfigPath,
// schema
configSchema, windowStateSchema, createDefaultConfig, CONFIG_VERSION,
DEFAULT_VOLUME, LoungeConfig, WindowState, ConfigSchema, JsonValue,
// persistence internals (useful for tests)
writeFileAtomic, AtomicWriteDeps, createPluginStorage, PluginStorage,
PluginStorageOptions, pluginStorageFilePath, PLUGIN_STORAGE_DIRECTORY,
// migrations
migrateConfig, Migration, MigrationContext, Migrator, PluginConfigStore,
VersionedConfig,
// errors + logging
StoreError, StoreErrorCode, Logger, LogLevel, createConsoleLogger,
createSilentLogger, assertPluginId, assertStorageKey,
```

## Tests

`vitest run` with real temp directories:

- atomic write keeps the old file intact when `rename` fails, and cleans up the temp file;
- corrupt JSON and schema-invalid JSON both produce a `.corrupt-*.bak` backup;
- debounce coalesces bursts into one write (fake timers), `flush()` bypasses the window, concurrent flushes serialize, `dispose()` saves;
- plugin configs are namespaced and validated by the owner's schema;
- migrations: v1→v2, multi-step chains, gap/too-new/wrong-version refusals;
- plugin storage CRUD, per-plugin file isolation and corrupt-file recovery.
