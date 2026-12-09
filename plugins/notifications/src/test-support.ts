/**
 * Test harness: a real plugin context, plus a recording notification seam.
 *
 * Everything is the kit's own machinery — a real `@lounge/store` config store in
 * a temp directory, a real core state store, a fake overlay factory — except the
 * two things this plugin is about: `ctx.notify`, which records instead of
 * showing, and the ability to build a context with no seam at all.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createLoungeStore } from "@lounge/core";
import type { LoungeStore, Track } from "@lounge/core";
import { createOverlayService, createPluginContext } from "@lounge/plugin-kit";
import type {
  NotifySeam,
  OverlayWindowFactory,
  PluginContext,
  PluginDefinition,
} from "@lounge/plugin-kit";
import { createConfigStore, createSilentLogger } from "@lounge/store";

const noop = (): void => {
  // Deliberately empty: the fake overlay has nothing to focus or report.
};

/** Nothing here opens a panel, so the factory only satisfies the contract. */
const createFakeOverlayFactory = (): OverlayWindowFactory => () => ({
  close: noop,
  focus: noop,
  loadURL: () => Promise.resolve(),
  webContents: { setWindowOpenHandler: noop },
});

/** One toast the seam was asked to show. */
export interface Toast {
  readonly body: string;
  readonly title: string;
}

export interface TestContext {
  readonly ctx: PluginContext;
  readonly stateStore: LoungeStore;
  /** Toasts recorded so far, in order. */
  readonly toasts: Toast[];
  readonly cleanup: () => Promise<void>;
}

/** The track shape the store accepts; only the ids matter to this plugin. */
export const track = (videoId: string, author = "Channel"): Track => ({
  author,
  lengthSeconds: 180,
  thumbnails: [],
  title: `Track ${videoId}`,
  videoId,
});

export interface TestContextOptions {
  /** `false` builds a context WITHOUT the seam, like a bare kit host. */
  readonly withSeam?: boolean;
}

export const createTestContext = async (
  definition: PluginDefinition,
  options: TestContextOptions = {}
): Promise<TestContext> => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "lounge-plugin-notifications-test-")
  );
  const configStore = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });
  const stateStore = createLoungeStore();
  const toasts: Toast[] = [];

  const notify: NotifySeam | undefined =
    options.withSeam === false
      ? undefined
      : {
          show: (title, body) => {
            toasts.push({ body, title });
          },
        };

  const ctx = createPluginContext(definition, {
    configStore,
    overlays: createOverlayService(createFakeOverlayFactory()),
    stateStore,
    ...(notify === undefined ? {} : { notify }),
  });

  return {
    cleanup: async () => {
      await configStore.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    ctx,
    stateStore,
    toasts,
  };
};

/** A track start as the integration core publishes it: playing, not paused. */
export const startTrack = (stateStore: LoungeStore, next: Track): void => {
  stateStore.update({
    playback: { ...stateStore.get().playback, paused: false },
    track: next,
  });
};

/**
 * The queue anchor a cold launch restores: the track is seeded while playback
 * stays paused, exactly as the core does before anything has played.
 */
export const seedQueueAnchor = (
  stateStore: LoungeStore,
  anchor: Track
): void => {
  stateStore.update({ track: anchor });
};
