import { describe, expect, it } from "vitest";

import type { ConfigRecord } from "./dotted-path";
import { StoreError } from "./errors";
import { toJsonValue } from "./json-value";
import { createSilentLogger } from "./logger";
import { migrateConfig } from "./migrate";
import type { Migrator, PluginConfigStore } from "./migrate";
import type { JsonValue } from "./schema";

const createMemoryStore = (
  initial: ConfigRecord = {}
): PluginConfigStore & { snapshot: () => ConfigRecord } => {
  const data = structuredClone(initial);
  return {
    getPluginConfig: (pluginId: string): JsonValue | undefined =>
      toJsonValue(data[pluginId]),
    setPluginConfig: <T>(pluginId: string, value: T): T => {
      data[pluginId] = structuredClone(value);
      return value;
    },
    snapshot: () => structuredClone(data),
  };
};

const logger = createSilentLogger();

const storeErrorFrom = (action: () => void): StoreError => {
  let failure: unknown;
  try {
    action();
  } catch (error: unknown) {
    failure = error;
  }

  expect(failure).toBeInstanceOf(StoreError);

  if (!(failure instanceof StoreError)) {
    throw new TypeError("expected a StoreError");
  }
  return failure;
};

describe(migrateConfig, () => {
  it("applies a v1 -> v2 migration and persists the result", () => {
    const store = createMemoryStore({ alpha: { version: 1, theme: "old" } });
    const migrations: Migrator = {
      1: (old) => ({
        ...old,
        theme: old.theme === "old" ? "new" : old.theme,
        version: 2,
      }),
    };

    const result = migrateConfig(store, "alpha", migrations, { logger });

    expect(result).toStrictEqual({ version: 2, theme: "new" });
    expect(store.snapshot().alpha).toStrictEqual({ version: 2, theme: "new" });
  });

  it("chains incremental migrations up to the newest known version", () => {
    const store = createMemoryStore({ alpha: { version: 1, steps: [] } });
    const migrations: Migrator = {
      1: (old) => ({
        ...old,
        steps: [...(old.steps as string[]), "one"],
        version: 2,
      }),
      2: (old) => ({
        ...old,
        steps: [...(old.steps as string[]), "two"],
        version: 3,
      }),
    };

    const result = migrateConfig(store, "alpha", migrations, { logger });

    expect(result).toMatchObject({ version: 3, steps: ["one", "two"] });
    expect(store.snapshot().alpha).toMatchObject({ steps: ["one", "two"] });
  });

  it("leaves an up-to-date config untouched", () => {
    const store = createMemoryStore({ alpha: { version: 2, theme: "new" } });
    const migrations: Migrator = {
      1: (old) => ({ ...old, version: 2 }),
    };
    let calls = 0;
    const spyStore = {
      ...store,
      setPluginConfig: <T>(pluginId: string, value: T): T => {
        calls += 1;
        return store.setPluginConfig(pluginId, value);
      },
    };

    const result = migrateConfig(spyStore, "alpha", migrations, { logger });

    expect(result).toStrictEqual({ version: 2, theme: "new" });
    expect(calls).toBe(0);
  });

  it("returns undefined when the plugin has no config", () => {
    const store = createMemoryStore();

    expect(migrateConfig(store, "alpha", {}, { logger })).toBeUndefined();
  });

  it("refuses a config written by a newer app version", () => {
    const store = createMemoryStore({ alpha: { version: 5 } });
    const migrations: Migrator = { 1: (old) => ({ ...old, version: 2 }) };

    const error = storeErrorFrom(() =>
      migrateConfig(store, "alpha", migrations, { logger })
    );

    expect(error.code).toBe("unsupported-version");

    expect(store.snapshot().alpha).toStrictEqual({ version: 5 });
  });

  it("refuses a migration chain with a gap instead of dropping data", () => {
    const store = createMemoryStore({ alpha: { version: 1 } });
    const migrations: Migrator = {
      1: (old) => ({ ...old, version: 2 }),
      3: (old) => ({ ...old, version: 4 }),
    };

    const error = storeErrorFrom(() =>
      migrateConfig(store, "alpha", migrations, { logger })
    );

    expect(error.code).toBe("migration-gap");

    expect(store.snapshot().alpha).toStrictEqual({ version: 1 });
  });

  it("refuses a migration that does not bump the version", () => {
    const store = createMemoryStore({ alpha: { version: 1 } });
    const migrations: Migrator = {
      1: (old) => ({ ...old }),
    };

    const error = storeErrorFrom(() =>
      migrateConfig(store, "alpha", migrations, { logger })
    );

    expect(error.code).toBe("migration-failed");
  });

  it("refuses an unversioned plugin config", () => {
    const store = createMemoryStore({ alpha: { theme: "dark" } });

    const error = storeErrorFrom(() =>
      migrateConfig(store, "alpha", {}, { logger })
    );

    expect(error.code).toBe("migration-failed");

    expect(store.snapshot().alpha).toStrictEqual({ theme: "dark" });
  });
});
