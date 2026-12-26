import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { backupInvalidFile } from "./persistence";

let directory: string;
let filePath: string;

describe("persistence", () => {
  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "lounge-persistence-"));
    filePath = path.join(directory, "config.json");
    await writeFile(filePath, "{ not json");
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(directory, { force: true, recursive: true });
  });

  describe(backupInvalidFile, () => {
    it("gives two backups taken in the same millisecond distinct paths", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2025-01-02T03:04:05.678Z"));

      const first = await backupInvalidFile(filePath);
      const second = await backupInvalidFile(filePath);

      expect(first).not.toBe(second);
      await expect(readFile(first, "utf-8")).resolves.toBe("{ not json");
      await expect(readFile(second, "utf-8")).resolves.toBe("{ not json");
    });
  });
});
