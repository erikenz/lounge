import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { UntrustedRecord } from "@lounge/core";
import * as storeApi from "@lounge/store";
import {
  CONFIG_VERSION,
  configSchema,
  createConfigStore,
  createPluginStorage,
  createSilentLogger,
  migrateConfig,
  pluginStorageFilePath,
} from "@lounge/store";
import type { VersionedConfig } from "@lounge/store";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Light integration checks for `@lounge/store` from a consumer's point of view.
 *
 * `packages/store` owns the exhaustive suite for its own behaviour; what matters
 * here is that the API this repository's other packages are expected to use
 * still exists, still round-trips through a real file, and still isolates
 * plugins from each other.
 */

const directories: string[] = [];

const makeDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(path.join(tmpdir(), "lounge-testing-"));
  directories.push(directory);
  return directory;
};

describe("store integration", () => {
  afterEach(async () => {
    await Promise.all(
      directories
        .splice(0)
        .map((directory) => rm(directory, { force: true, recursive: true }))
    );
  });

  describe("config store round-trip", () => {
    it("persists window geometry and volume across a reopen", async () => {
      const directory = await makeDirectory();

      const first = await createConfigStore({
        directory,
        fileName: "config.json",
        logger: createSilentLogger(),
      });
      first.set("volume", 0.42);
      first.set("window.x", 120);
      first.set("window.y", -40);
      first.set("window.width", 1280);
      first.set("window.height", 800);
      first.set("window.maximized", true);
      await first.flush();
      await first.dispose();

      const onDisk = JSON.parse(
        await readFile(first.filePath, "utf-8")
      ) as UntrustedRecord;

      expect(onDisk.volume).toBe(0.42);
      expect(configSchema.safeParse(onDisk).success).toBe(true);

      const reopened = await createConfigStore({
        directory,
        fileName: "config.json",
        logger: createSilentLogger(),
      });

      expect(reopened.get("volume")).toBe(0.42);
      expect(reopened.get("window")).toStrictEqual({
        height: 800,
        maximized: true,
        width: 1280,
        x: 120,
        y: -40,
      });
      expect(reopened.get("version")).toBe(CONFIG_VERSION);

      await reopened.dispose();
    });

    it("keeps plugin configs apart inside the shared document", async () => {
      const directory = await makeDirectory();
      const store = await createConfigStore({
        directory,
        fileName: "config.json",
        logger: createSilentLogger(),
      });

      store.setPluginConfig("alpha", { enabled: true });
      store.setPluginConfig("beta", { level: 3 });
      await store.flush();

      expect(store.getPluginConfig("alpha")).toStrictEqual({ enabled: true });
      expect(store.getPluginConfig("beta")).toStrictEqual({ level: 3 });
      expect(store.getPluginConfig("gamma")).toBeUndefined();

      await store.dispose();
    });
  });

  describe("migrateConfig v1 -> v2 -> v3", () => {
    const migrations = {
      1: (old: VersionedConfig) => ({
        ...old,
        renamedKey: old.legacyKey,
        version: 2,
      }),
      2: (old: VersionedConfig) => ({ ...old, shards: 4, version: 3 }),
    };

    it("walks the local migration table to the newest version", async () => {
      const directory = await makeDirectory();
      const store = await createConfigStore({
        directory,
        fileName: "config.json",
        logger: createSilentLogger(),
      });
      store.setPluginConfig("alpha", { legacyKey: "kept", version: 1 });

      const migrated = migrateConfig(store, "alpha", migrations, {
        logger: createSilentLogger(),
      });

      expect(migrated).toStrictEqual({
        legacyKey: "kept",
        renamedKey: "kept",
        shards: 4,
        version: 3,
      });

      await store.flush();

      expect(store.getPluginConfig("alpha")).toStrictEqual(migrated);

      await store.dispose();
    });

    it("returns undefined when the plugin has no config yet", async () => {
      const directory = await makeDirectory();
      const store = await createConfigStore({
        directory,
        fileName: "config.json",
        logger: createSilentLogger(),
      });

      expect(
        migrateConfig(store, "alpha", migrations, {
          logger: createSilentLogger(),
        })
      ).toBeUndefined();

      await store.dispose();
    });

    it("refuses a chain with a gap instead of dropping data", async () => {
      const directory = await makeDirectory();
      const store = await createConfigStore({
        directory,
        fileName: "config.json",
        logger: createSilentLogger(),
      });
      store.setPluginConfig("alpha", { legacyKey: "kept", version: 1 });

      expect(() =>
        migrateConfig(
          store,
          "alpha",
          { 2: (_old: VersionedConfig) => ({ version: 3 }) },
          { logger: createSilentLogger() }
        )
      ).toThrow(/migration/u);

      await store.dispose();
    });
  });

  describe("plugin storage isolation", () => {
    it("gives two plugin ids separate files and separate data", async () => {
      const directory = await makeDirectory();
      const alpha = await createPluginStorage({
        directory,
        logger: createSilentLogger(),
        pluginId: "alpha",
      });
      const beta = await createPluginStorage({
        directory,
        logger: createSilentLogger(),
        pluginId: "beta",
      });

      alpha.set("greeting", "hi");
      alpha.set("nested", { depth: 1 });
      beta.set("greeting", "yo");

      expect(alpha.all()).toStrictEqual({
        greeting: "hi",
        nested: { depth: 1 },
      });
      expect(beta.all()).toStrictEqual({ greeting: "yo" });
      expect(alpha.filePath).not.toBe(beta.filePath);
      expect(alpha.filePath).toBe(pluginStorageFilePath(directory, "alpha"));

      await alpha.flush();
      await beta.flush();
      await alpha.dispose();
      await beta.dispose();

      const files = await readdir(path.join(directory, "plugin-storage"));

      expect(files.toSorted()).toStrictEqual(["alpha.json", "beta.json"]);

      const reopenedAlpha = await createPluginStorage({
        directory,
        logger: createSilentLogger(),
        pluginId: "alpha",
      });

      expect(reopenedAlpha.all()).toStrictEqual({
        greeting: "hi",
        nested: { depth: 1 },
      });

      await reopenedAlpha.dispose();
    });
  });

  describe("exported API drift", () => {
    it("exports exactly the documented runtime surface", () => {
      expect(Object.keys(storeApi).toSorted()).toStrictEqual([
        "CONFIG_VERSION",
        "DEFAULT_CHECK_ON_START",
        "DEFAULT_CUSTOM_THEME",
        "DEFAULT_LANGUAGE",
        "DEFAULT_MENU_AUTO_HIDE",
        "DEFAULT_RESUME_ON_START",
        "DEFAULT_THEME_MODE",
        "DEFAULT_VOLUME",
        "PLUGIN_STORAGE_DIRECTORY",
        "StoreError",
        "THEME_MODE_VALUES",
        "appearanceSchema",
        "assertPluginId",
        "assertStorageKey",
        "configSchema",
        "createConfigStore",
        "createConsoleLogger",
        "createDefaultConfig",
        "createPluginStorage",
        "createSilentLogger",
        "languageSchema",
        "menuSchema",
        "migrateConfig",
        "pluginStorageFilePath",
        "readDottedPath",
        "resumeSchema",
        "splitDottedPath",
        "themeModePreferenceSchema",
        "toJsonValue",
        "updatesSchema",
        "windowStateSchema",
        "writeDottedPath",
        "writeFileAtomic",
      ]);
    });
  });
});
