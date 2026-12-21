/**
 * Shared JSON persistence machinery for the config store and plugin storage:
 * loading with corrupt-file backup, and debounced + serialized atomic writes.
 */
import { copyFile, readFile } from "node:fs/promises";

import { writeFileAtomic } from "./atomic";
import type { AtomicWriteDeps } from "./atomic";
import { isNotFoundError, StoreError } from "./errors";
import type { Logger } from "./logger";

/** Short enough to feel immediate, long enough to coalesce bursts of sets. */
export const DEFAULT_DEBOUNCE_MS = 50;

export type LoadFileResult =
  | { status: "missing" }
  | { status: "loaded"; value: unknown }
  | { status: "corrupt"; backupPath: string };

let backupCounter = 0;

const backupPathFor = (filePath: string): string => {
  backupCounter += 1;
  const stamp = new Date().toISOString().replaceAll(/[:.]/gu, "-");
  return `${filePath}.corrupt-${stamp}-${process.pid}-${backupCounter}.bak`;
};

/**
 * Copy an unreadable/invalid file aside before it is overwritten, so the user's
 * broken data is never destroyed silently.
 */
export const backupInvalidFile = async (filePath: string): Promise<string> => {
  const backupPath = backupPathFor(filePath);
  await copyFile(filePath, backupPath);
  return backupPath;
};

/**
 * Read and JSON-parse a file. A missing file is not an error; unparseable
 * content is backed up and reported as `corrupt`.
 */
export const readJsonFile = async (
  filePath: string,
  options: { logger: Logger }
): Promise<LoadFileResult> => {
  let text: string;
  try {
    text = await readFile(filePath, "utf-8");
  } catch (error) {
    if (isNotFoundError(error)) {
      return { status: "missing" };
    }
    throw new StoreError("read-failed", `Failed to read ${filePath}`, {
      cause: error,
    });
  }

  try {
    return { status: "loaded", value: JSON.parse(text) as unknown };
  } catch (error) {
    const backupPath = await backupInvalidFile(filePath);
    options.logger.warn(`Invalid JSON in ${filePath}; backed up and reset`, {
      backupPath,
      error,
    });
    return { status: "corrupt", backupPath };
  }
};

export interface JsonWriterOptions {
  filePath: string;
  getSnapshot: () => unknown;
  debounceMs: number;
  logger: Logger;
  writeDeps?: Partial<AtomicWriteDeps>;
}

// Keeps the queue chain from ever rejecting; callers await `next` directly and
// still see the failure.
const ignoreError = (): void => {
  // Intentionally empty: see the comment above.
};

export interface JsonWriter {
  readonly filePath: string;
  /** Mark state dirty and schedule a debounced write. Throws once disposed. */
  markDirty: () => void;
  /** Write pending state now, awaiting every earlier queued write. */
  flush: () => Promise<void>;
  /** Flush and stop accepting mutations. Write failures are logged, not thrown. */
  dispose: () => Promise<void>;
}

const serialize = (value: unknown, filePath: string): string => {
  try {
    return `${JSON.stringify(value, null, 2)}\n`;
  } catch (error) {
    throw new StoreError(
      "write-failed",
      `Cannot serialize ${filePath} to JSON`,
      { cause: error }
    );
  }
};

/**
 * Debounced, serialized writer.
 *
 * All writes go through one promise chain, so two overlapping flushes (or a
 * timer-driven flush racing an explicit one) can never interleave. The snapshot
 * is taken when a write starts, so a flush always persists the latest state.
 */
export const createJsonWriter = (options: JsonWriterOptions): JsonWriter => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let disposed = false;
  let queue: Promise<void> = Promise.resolve();

  const clearTimer = (): void => {
    if (timer === undefined) {
      return;
    }
    clearTimeout(timer);
    timer = undefined;
  };

  const run = (task: () => Promise<void>): Promise<void> => {
    // `queue` never rejects (it is normalized below), so `then` always runs.
    const next = queue.then(task);
    queue = next.catch(ignoreError);
    return next;
  };

  const writeTask = async (): Promise<void> => {
    if (!dirty) {
      return;
    }
    dirty = false;
    try {
      await writeFileAtomic(
        options.filePath,
        serialize(options.getSnapshot(), options.filePath),
        options.writeDeps
      );
    } catch (error) {
      // Keep the state marked dirty so the next flush retries instead of
      // losing the mutation.
      dirty = true;
      throw error instanceof StoreError
        ? error
        : new StoreError(
            "write-failed",
            `Failed to write ${options.filePath}`,
            { cause: error }
          );
    }
  };

  const flush = async (): Promise<void> => {
    clearTimer();
    await run(writeTask);
  };

  const markDirty = (): void => {
    if (disposed) {
      throw new StoreError("disposed", "Cannot write to a disposed store");
    }
    dirty = true;
    if (timer !== undefined) {
      return;
    }
    const flushAndLog = async (): Promise<void> => {
      try {
        await flush();
      } catch (error) {
        options.logger.error(
          `Debounced save of ${options.filePath} failed`,
          error
        );
      }
    };

    // A timer is inherently callback-based; the callback only starts the same
    // promise chain that `flush()` uses.
    // oxlint-disable-next-line promise/prefer-await-to-callbacks
    timer = setTimeout(() => {
      timer = undefined;
      void flushAndLog();
    }, options.debounceMs);
  };

  const dispose = async (): Promise<void> => {
    if (disposed) {
      return;
    }
    disposed = true;
    clearTimer();
    try {
      await run(writeTask);
    } catch (error) {
      options.logger.error(
        `Final save of ${options.filePath} failed; changes may be lost`,
        error
      );
    }
  };

  return {
    filePath: options.filePath,
    markDirty,
    flush,
    dispose,
  };
};
