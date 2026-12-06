/**
 * Atomic file replacement.
 *
 * Write into a sibling temp file, fsync it, then `rename` it over the target.
 * On POSIX `rename` is atomic; on Windows it is "atomic enough" but can fail
 * transiently with EPERM/EBUSY/EACCES/EEXIST while an antivirus or indexer holds
 * the target open, so those codes are retried briefly before giving up.
 *
 * Only `node:fs/promises` is used: this package must stay runnable outside
 * Electron (unit tests run against temp directories).
 */
import { mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { errorCode } from "./errors";

export interface AtomicWriteDeps {
  rename: typeof rename;
  unlink: typeof unlink;
}

const RETRYABLE_RENAME_CODES = new Set(["EACCES", "EBUSY", "EEXIST", "EPERM"]);
const RENAME_ATTEMPTS = 5;
const RENAME_RETRY_DELAY_MS = 15;

let tempCounter = 0;

const nextTempPath = (filePath: string): string => {
  tempCounter += 1;
  const name = path.basename(filePath);
  return path.join(
    path.dirname(filePath),
    `.${name}.${process.pid}-${tempCounter}.tmp`
  );
};

const renameWithRetry = async (
  from: string,
  to: string,
  renameFile: typeof rename
): Promise<void> => {
  for (let attempt = 0; attempt < RENAME_ATTEMPTS; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop
      await renameFile(from, to);
      return;
    } catch (error) {
      const code = errorCode(error);
      const retryable = code !== undefined && RETRYABLE_RENAME_CODES.has(code);
      if (!retryable || attempt === RENAME_ATTEMPTS - 1) {
        throw error;
      }
      // Retries are sequential by definition: each attempt targets the same
      // temp file, so parallelizing them would race.
      // oxlint-disable-next-line no-await-in-loop
      await delay(RENAME_RETRY_DELAY_MS);
    }
  }
};

/**
 * Replace `filePath` with `contents`, never leaving a partially written file
 * behind. `deps` exists so tests can inject a failing `rename`.
 */
export const writeFileAtomic = async (
  filePath: string,
  contents: string,
  deps: Partial<AtomicWriteDeps> = {}
): Promise<void> => {
  const renameFile = deps.rename ?? rename;
  const unlinkFile = deps.unlink ?? unlink;
  const tempPath = nextTempPath(filePath);

  await mkdir(path.dirname(filePath), { recursive: true });

  try {
    const handle = await open(tempPath, "w", 0o600);
    try {
      await handle.writeFile(contents, "utf-8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(tempPath, filePath, renameFile);
  } catch (error) {
    await unlinkFile(tempPath).catch(() => {
      // Best effort: the original write error is the one worth reporting.
    });
    throw error;
  }
};
