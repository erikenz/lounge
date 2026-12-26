import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StoreError } from "./errors";
import { createSilentLogger } from "./logger";
import {
  createPluginStorage,
  PLUGIN_STORAGE_DIRECTORY,
} from "./plugin-storage";

let directory: string;

const open = (pluginId = "alpha") =>
  createPluginStorage({
    directory,
    pluginId,
    logger: createSilentLogger(),
  });

describe("plugin storage", () => {
  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "lounge-plugin-storage-"));
  });

  afterEach(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  describe(createPluginStorage, () => {
    it("does not create a file until something is written", async () => {
      const storage = await open();

      expect(storage.get("theme")).toBeUndefined();
      expect(storage.all()).toStrictEqual({});
      await expect(
        stat(path.join(directory, PLUGIN_STORAGE_DIRECTORY))
      ).rejects.toThrow(/ENOENT/u);

      await storage.dispose();
    });

    it("supports get/set/delete/all/clear and persists on flush", async () => {
      const storage = await open();
      storage.set("theme", "dark");
      storage.set("recent", ["a", "b"]);
      await storage.flush();

      expect(storage.get("theme")).toBe("dark");
      expect(storage.all()).toStrictEqual({
        recent: ["a", "b"],
        theme: "dark",
      });

      const reloaded = await open();

      expect(reloaded.get("theme")).toBe("dark");
      expect(reloaded.get("recent")).toStrictEqual(["a", "b"]);

      expect(storage.delete("theme")).toBe(true);
      expect(storage.delete("theme")).toBe(false);

      await storage.flush();
      const afterDelete = await open();

      expect(afterDelete.all()).toStrictEqual({ recent: ["a", "b"] });

      storage.clear();
      await storage.flush();
      const afterClear = await open();

      expect(afterClear.all()).toStrictEqual({});

      await afterDelete.dispose();
      await afterClear.dispose();
      await reloaded.dispose();
      await storage.dispose();
    });

    it("writes one namespaced file per plugin", async () => {
      const alpha = await open("alpha");
      const beta = await open("beta");

      expect(alpha.filePath).toBe(
        path.join(directory, PLUGIN_STORAGE_DIRECTORY, "alpha.json")
      );

      alpha.set("shared", "alpha-value");
      beta.set("shared", "beta-value");
      await Promise.all([alpha.flush(), beta.flush()]);

      expect(alpha.get("shared")).toBe("alpha-value");
      expect(beta.get("shared")).toBe("beta-value");
      expect(JSON.parse(await readFile(alpha.filePath, "utf-8"))).toStrictEqual(
        {
          shared: "alpha-value",
        }
      );

      const files = await readdir(path.dirname(alpha.filePath));

      expect(files.toSorted()).toStrictEqual(["alpha.json", "beta.json"]);

      await alpha.dispose();
      await beta.dispose();
    });

    it("rejects plugin ids that could escape the storage directory", async () => {
      await expect(open("../evil")).rejects.toThrow(StoreError);
      await expect(open("a/b")).rejects.toThrow(/Invalid plugin id/u);
    });

    it("rejects unsafe storage keys", async () => {
      const storage = await open();

      expect(() => {
        storage.set("__proto__", "x");
      }).toThrow(StoreError);
      expect(() => storage.get("__proto__")).toThrow(StoreError);
      expect(() => {
        storage.set("", 1);
      }).toThrow(/Invalid storage key/u);

      await storage.dispose();
    });

    it("rejects values that cannot be persisted as JSON", async () => {
      const storage = await open();

      expect(() => {
        storage.set("fn", () => 1);
      }).toThrow(/not JSON-serializable/u);

      await storage.dispose();
    });

    it("backs up a corrupt file and starts empty", async () => {
      const filePath = path.join(
        directory,
        PLUGIN_STORAGE_DIRECTORY,
        "alpha.json"
      );
      await mkdir(path.dirname(filePath), { recursive: true });
      await writeFile(filePath, "not json at all");

      const recovered = await open();

      expect(recovered.all()).toStrictEqual({});

      const files = await readdir(path.dirname(filePath));

      expect(files.some((name) => name.includes(".corrupt-"))).toBe(true);

      await recovered.dispose();
    });

    it("throws on writes after dispose", async () => {
      const storage = await open();
      await storage.dispose();

      expect(() => {
        storage.set("theme", "dark");
      }).toThrow(StoreError);
      expect(storage.get("theme")).toBeUndefined();
    });
  });
});
