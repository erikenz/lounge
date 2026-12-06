import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeFileAtomic } from "./atomic";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "lounge-atomic-"));
});

afterEach(async () => {
  await rm(directory, { force: true, recursive: true });
});

describe("writeFileAtomic", () => {
  it("creates missing directories and writes the file", async () => {
    const target = path.join(directory, "nested", "deep", "config.json");

    await writeFileAtomic(target, "hello");

    expect(await readFile(target, "utf-8")).toBe("hello");
    const entries = await readdir(path.dirname(target));
    expect(entries.toSorted()).toEqual(["config.json"]);
  });

  it("replaces an existing file's contents", async () => {
    const target = path.join(directory, "config.json");
    await writeFile(target, "before");

    await writeFileAtomic(target, "after");

    expect(await readFile(target, "utf-8")).toBe("after");
    expect(await readdir(directory)).toEqual(["config.json"]);
  });

  it("keeps the old file intact and cleans up when the rename fails", async () => {
    const target = path.join(directory, "config.json");
    await writeFile(target, "original");
    let renameCalls = 0;

    await expect(
      writeFileAtomic(target, "replacement", {
        rename: () => {
          renameCalls += 1;
          throw new Error("injected rename failure");
        },
      })
    ).rejects.toThrow("injected rename failure");

    expect(renameCalls).toBe(1);
    expect(await readFile(target, "utf-8")).toBe("original");
    expect(await readdir(directory)).toEqual(["config.json"]);
  });

  it("does not retry non-transient rename failures", async () => {
    const target = path.join(directory, "config.json");
    let renameCalls = 0;

    await expect(
      writeFileAtomic(target, "x", {
        rename: () => {
          renameCalls += 1;
          const error = new Error("disk gone") as Error & { code: string };
          error.code = "EIO";
          throw error;
        },
      })
    ).rejects.toThrow("disk gone");

    expect(renameCalls).toBe(1);
  });
});
