/**
 * A real `@lounge/store` config store in an OS temp directory.
 *
 * The plugin runtime and context tests exercise real persistence (atomic JSON
 * writes included) instead of a hand-rolled store double.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createConfigStore, createSilentLogger } from "@lounge/store";
import type { ConfigStore } from "@lounge/store";

export interface TempConfigStore {
  readonly directory: string;
  readonly store: ConfigStore;
  readonly cleanup: () => Promise<void>;
}

export const createTempConfigStore = async (): Promise<TempConfigStore> => {
  const directory = await mkdtemp(path.join(tmpdir(), "lounge-plugin-kit-"));
  const store = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });

  return {
    cleanup: async () => {
      await store.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    directory,
    store,
  };
};
