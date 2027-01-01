import {
  access,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { ConfigRecord } from "./dotted-path";
import { StoreError } from "./errors";
import { createSilentLogger } from "./logger";
import {
  appearanceSchema,
  DEFAULT_CHECK_ON_START,
  DEFAULT_CUSTOM_THEME,
  DEFAULT_MENU_AUTO_HIDE,
  DEFAULT_RESUME_ON_START,
  DEFAULT_THEME_MODE,
  DEFAULT_VOLUME,
  menuSchema,
  resumeSchema,
  updatesSchema,
} from "./schema";
import { createConfigStore } from "./store";
import type { ConfigStore } from "./store";

const fileName = "config.json";
let directory: string;
let filePath: string;

const fileExists = async (target: string): Promise<boolean> => {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
};

const readConfig = async (): Promise<ConfigRecord> =>
  JSON.parse(await readFile(filePath, "utf-8")) as ConfigRecord;

const openStore = (): Promise<ConfigStore> =>
  createConfigStore({
    directory,
    fileName,
    logger: createSilentLogger(),
  });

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

describe("store", () => {
  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "lounge-store-"));
    filePath = path.join(directory, fileName);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(directory, { force: true, recursive: true });
  });

  describe(createConfigStore, () => {
    it("starts from defaults when the file is missing and does not create it", async () => {
      const store = await openStore();

      expect(store.get("version")).toBe(1);
      expect(store.get("volume")).toBe(DEFAULT_VOLUME);
      expect(store.get("window")).toStrictEqual({});
      expect(store.get("plugins")).toStrictEqual({});
      expect(store.get("updates.checkOnStart")).toBe(DEFAULT_CHECK_ON_START);
      expect(store.get("menu.autoHide")).toBe(DEFAULT_MENU_AUTO_HIDE);
      expect(store.get("resume.enabled")).toBe(DEFAULT_RESUME_ON_START);
      expect(store.get("appearance.customTheme")).toBe(DEFAULT_CUSTOM_THEME);
      expect(store.get("appearance.mode")).toBe(DEFAULT_THEME_MODE);
      await expect(fileExists(filePath)).resolves.toBe(false);

      await store.dispose();
    });

    it("persists the update toggle and reloads it", async () => {
      const store = await openStore();
      store.set("updates", { checkOnStart: false });
      await store.flush();
      await store.dispose();

      const reopened = await openStore();

      expect(reopened.get("updates.checkOnStart")).toBe(false);

      await reopened.dispose();
    });

    it("persists the menu auto-hide toggle and reloads it", async () => {
      const store = await openStore();
      store.set("menu.autoHide", true);
      await store.flush();
      await store.dispose();

      const reopened = await openStore();

      expect(reopened.get("menu.autoHide")).toBe(true);

      await reopened.dispose();
    });

    it("persists the resume option and last page, and clears the page when disabled", async () => {
      const store = await openStore();
      store.set("resume.enabled", true);
      store.set("resume.lastUrl", "https://music.youtube.com/watch?v=abc");
      await store.flush();
      await store.dispose();

      const reopened = await openStore();

      expect(reopened.get("resume")).toStrictEqual({
        enabled: true,
        lastUrl: "https://music.youtube.com/watch?v=abc",
      });

      reopened.set("resume", { enabled: false });
      await reopened.flush();
      await reopened.dispose();

      const cleared = await openStore();

      expect(cleared.get("resume")).toStrictEqual({ enabled: false });

      await cleared.dispose();
    });

    it("gives a file written before the updates key the default", async () => {
      // The key was added after the file format shipped: an older document must
      // load as-is, not be backed up as invalid.
      await writeFile(
        filePath,
        JSON.stringify({ plugins: {}, version: 1, volume: 0.5, window: {} })
      );

      const store = await openStore();

      expect(store.get("updates.checkOnStart")).toBe(DEFAULT_CHECK_ON_START);
      expect(store.get("menu.autoHide")).toBe(DEFAULT_MENU_AUTO_HIDE);
      expect(store.get("resume.enabled")).toBe(DEFAULT_RESUME_ON_START);
      expect(store.get("volume")).toBe(0.5);

      await store.dispose();
    });

    it("persists a set and reloads it from disk", async () => {
      const store = await openStore();
      store.set("volume", 0.25);
      store.set("window", { height: 720, width: 1280, x: 40, y: 40 });
      await store.dispose();

      const reloaded = await openStore();

      expect(reloaded.get("volume")).toBe(0.25);
      expect(reloaded.get("window.width")).toBe(1280);
      expect(reloaded.get("window.maximized")).toBeUndefined();

      await reloaded.dispose();
    });

    it("writes readable JSON with the root version", async () => {
      const store = await openStore();
      store.set("volume", 0.5);
      await store.flush();
      await store.dispose();

      const raw = await readFile(filePath, "utf-8");

      expect(raw.endsWith("\n")).toBe(true);
      await expect(readConfig()).resolves.toMatchObject({
        version: 1,
        volume: 0.5,
      });
    });

    it("rejects invalid writes and leaves the stored value untouched", async () => {
      const store = await openStore();

      expect(() => {
        store.set("volume", 2);
      }).toThrow(StoreError);

      const error = storeErrorFrom(() => {
        store.set("volume", -1);
      });

      expect(error.code).toBe("invalid-config");

      expect(store.get("volume")).toBe(DEFAULT_VOLUME);

      await store.dispose();
    });

    it("rejects unknown and traversal paths", async () => {
      const store = await openStore();

      expect(() => {
        store.set("nope" as never, 1 as never);
      }).toThrow(/Unknown config path/u);
      expect(() => {
        store.set("window.__proto__.x" as never, 1 as never);
      }).toThrow(/Invalid config path/u);
      expect(() => {
        store.get("" as never);
      }).toThrow(/non-empty string/u);

      await store.dispose();
    });

    it("returns defensive copies from all() and get()", async () => {
      const store = await openStore();
      store.set("window", { width: 400 });

      const snapshot = store.all();
      snapshot.window.width = 9999;
      snapshot.plugins.injected = true;

      expect(store.get("window.width")).toBe(400);
      expect(store.getPluginConfig("injected")).toBeUndefined();

      await store.dispose();
    });

    it("hands getPluginConfig a JSON copy, not the stored object", async () => {
      const store = await openStore();
      store.setPluginConfig("alpha", { theme: "dark" });

      const read = store.getPluginConfig("alpha");

      expect(read).toStrictEqual({ theme: "dark" });

      // Mutating what was read must not reach the stored config.
      Object.assign(read ?? {}, { theme: "neon" });

      expect(store.getPluginConfig("alpha")).toStrictEqual({ theme: "dark" });

      await store.dispose();
    });

    it("recovers from corrupt JSON by backing it up and starting fresh", async () => {
      await writeFile(filePath, "{ not json");

      const store = await openStore();

      expect(store.all()).toMatchObject({ version: 1, volume: DEFAULT_VOLUME });

      const files = await readdir(directory);
      const backup = files.find((name) =>
        /^config\.json\.corrupt-.*\.bak$/u.test(name)
      );

      expect(backup).toBeDefined();
      expect(files).toContain(fileName);

      await store.dispose();
    });

    it("recovers from schema-invalid JSON by backing it up", async () => {
      await writeFile(
        filePath,
        JSON.stringify({ version: 1, volume: 42, window: {}, plugins: {} })
      );

      const store = await openStore();

      expect(store.get("volume")).toBe(DEFAULT_VOLUME);

      const files = await readdir(directory);
      const backup = files.find((name) => name.includes(".corrupt-"));

      expect(backup).toBeDefined();

      await store.dispose();
    });

    it("coalesces bursts of writes into a single debounced save", async () => {
      const { rename: realRename } = await import("node:fs/promises");
      const renames: string[] = [];
      const store = await createConfigStore({
        directory,
        fileName,
        logger: createSilentLogger(),
        writeDeps: {
          rename: (from, to) => {
            renames.push(String(to));
            return realRename(from, to);
          },
        },
      });
      vi.useFakeTimers();

      store.set("volume", 0.1);
      store.set("volume", 0.2);
      await vi.advanceTimersByTimeAsync(40);
      store.set("volume", 0.3);

      expect(renames).toHaveLength(0);
      await expect(fileExists(filePath)).resolves.toBe(false);

      await vi.advanceTimersByTimeAsync(10);
      await store.flush();

      expect(renames).toHaveLength(1);

      const afterBurst = await readConfig();

      expect(afterBurst.volume).toBe(0.3);

      vi.useRealTimers();
      await store.dispose();
    });

    it("flush persists immediately without waiting for the debounce window", async () => {
      const store = await openStore();
      store.set("volume", 0.4);
      await store.flush();

      await expect(fileExists(filePath)).resolves.toBe(true);

      const written = await readConfig();

      expect(written.volume).toBe(0.4);

      await store.dispose();
    });

    it("serializes concurrent flushes and leaves no temp files", async () => {
      const store = await openStore();
      store.set("volume", 0.1);
      store.set("volume", 0.6);
      await Promise.all([store.flush(), store.flush(), store.flush()]);
      store.set("volume", 0.7);

      const firstWrite = await readConfig();

      expect(firstWrite.volume).toBe(0.6);

      const files = await readdir(directory);

      expect(files.toSorted()).toStrictEqual([fileName]);

      await store.dispose();
      const finalWrite = await readConfig();

      expect(finalWrite.volume).toBe(0.7);
    });

    it("namespacees plugin configs and validates them with the owner's schema", async () => {
      const pluginSchema = z.object({ theme: z.enum(["dark", "light"]) });
      const store = await openStore();

      store.setPluginConfig("alpha", { theme: "dark" }, pluginSchema);
      store.setPluginConfig("beta", { anything: [1, 2, 3] });

      expect(store.getPluginConfig("alpha")).toStrictEqual({ theme: "dark" });
      expect(store.getPluginConfig("beta")).toStrictEqual({
        anything: [1, 2, 3],
      });
      expect(store.all().plugins).toStrictEqual({
        alpha: { theme: "dark" },
        beta: { anything: [1, 2, 3] },
      });

      expect(() =>
        store.setPluginConfig("alpha", { theme: "neon" }, pluginSchema)
      ).toThrow(/Invalid config for plugin "alpha"/u);
      expect(store.getPluginConfig("alpha")).toStrictEqual({ theme: "dark" });

      await store.flush();
      const reloaded = await openStore();

      expect(reloaded.getPluginConfig("alpha")).toStrictEqual({
        theme: "dark",
      });
      expect(reloaded.getPluginConfig("beta")).toStrictEqual({
        anything: [1, 2, 3],
      });

      await reloaded.dispose();
      await store.dispose();
    });

    it("rejects plugin ids that are unsafe as file names", async () => {
      const store = await openStore();

      expect(() => store.getPluginConfig("../escape")).toThrow(StoreError);
      expect(() => store.setPluginConfig("a/b", 1)).toThrow(
        /Invalid plugin id/u
      );

      await store.dispose();
    });

    it("throws on writes after dispose but still allows reads", async () => {
      const store = await openStore();
      store.set("volume", 0.2);
      await store.dispose();

      expect(store.get("volume")).toBe(0.2);
      expect(() => {
        store.set("volume", 0.3);
      }).toThrow(StoreError);

      await store.dispose();
    });

    it("accepts a custom root schema (defaults and bounds come from it)", async () => {
      const store = await createConfigStore({
        directory,
        fileName,
        logger: createSilentLogger(),
        schema: z.object({
          version: z.number().int().default(1),
          volume: z.number().min(0).max(0.5).default(0.2),
          window: z.object({ width: z.number().optional() }).default({}),
          plugins: z.record(z.string(), z.unknown()).default({}),
          updates: updatesSchema.default({
            checkOnStart: DEFAULT_CHECK_ON_START,
          }),
          menu: menuSchema.default({ autoHide: DEFAULT_MENU_AUTO_HIDE }),
          resume: resumeSchema.default({
            enabled: DEFAULT_RESUME_ON_START,
          }),
          appearance: appearanceSchema.default({
            customTheme: DEFAULT_CUSTOM_THEME,
            mode: DEFAULT_THEME_MODE,
          }),
          language: z.string().default("en"),
        }),
      });

      expect(store.get("volume")).toBe(0.2);

      store.set("volume", 0.5);

      expect(() => {
        store.set("volume", 0.6);
      }).toThrow(/failed validation/u);

      await store.dispose();
    });

    describe("subscribe", () => {
      it("notifies on a real change and re-reads the fresh value", async () => {
        const store = await openStore();
        const changes: (number | undefined)[] = [];
        const unsubscribe = store.subscribe(() => {
          changes.push(store.get("volume"));
        });

        store.set("volume", 0.3);

        expect(changes).toStrictEqual([0.3]);

        unsubscribe();
        await store.dispose();
      });

      it("stays silent for a write that lands on the stored value", async () => {
        const store = await openStore();
        // Both values exist before the subscription: the writes below change
        // nothing, so none of them may notify.
        store.set("volume", 0.3);
        store.setPluginConfig("demo", { theme: "dark" });
        const listener = vi.fn<(...args: unknown[]) => unknown>();
        store.subscribe(listener);

        store.set("volume", 0.3);
        store.setPluginConfig("demo", { theme: "dark" });

        expect(listener).not.toHaveBeenCalled();

        await store.dispose();
      });

      it("notifies for plugin-config mutations only when the slice changes", async () => {
        const store = await openStore();
        const listener = vi.fn<(...args: unknown[]) => unknown>();
        store.subscribe(listener);

        store.setPluginConfig("demo", { theme: "dark" });

        expect(listener).toHaveBeenCalledOnce();

        store.setPluginConfig("demo", { theme: "light" });

        expect(listener).toHaveBeenCalledTimes(2);

        await store.dispose();
      });

      it("unsubscribes cleanly", async () => {
        const store = await openStore();
        const listener = vi.fn<(...args: unknown[]) => unknown>();
        const unsubscribe = store.subscribe(listener);

        store.set("volume", 0.3);

        expect(listener).toHaveBeenCalledOnce();

        // Idempotent, like the state store's unsubscribe.
        unsubscribe();
        unsubscribe();
        store.set("volume", 0.4);

        expect(listener).toHaveBeenCalledOnce();

        await store.dispose();
      });

      it("lets one throwing listener not starve the others", async () => {
        const store = await openStore();
        const listener = vi.fn<(...args: unknown[]) => unknown>();
        store.subscribe(() => {
          throw new Error("broken subscriber");
        });
        store.subscribe(listener);

        expect(() => {
          store.set("volume", 0.3);
        }).not.toThrow();
        expect(listener).toHaveBeenCalledOnce();

        await store.dispose();
      });
    });
  });
});
