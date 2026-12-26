/**
 * Test harness: a real plugin context around real stores, with fake seams.
 *
 * The kit's own `test-support` directory is not part of its public exports, so
 * this file rebuilds the parts it needs from the kit's public factories: a real
 * `@lounge/store` config store in a temp directory, an overlay window factory that
 * records the document it was asked to load, and injectable seam fakes — the
 * sleep timer is interesting precisely because of what happens when the transport
 * seam is present and when it is not.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createLoungeStore } from "@lounge/core";
import type { LoungeStore } from "@lounge/core";
import { createOverlayService, createPluginContext } from "@lounge/plugin-kit";
import type {
  OverlayWindowFactory,
  OverlayWindowOptions,
  PluginContext,
  PluginContextDeps,
  PluginDefinition,
} from "@lounge/plugin-kit";
import { createConfigStore, createSilentLogger } from "@lounge/store";

const noop = (): void => {
  // Deliberately empty: a fake overlay has nothing to focus.
};

/** The panel HTML behind the `data:` URL the kit handed to `loadURL`. */
const decodeDataUrl = (url: string | undefined): string => {
  if (url === undefined) {
    return "";
  }
  const separator = url.indexOf(",");
  return separator === -1 ? "" : decodeURIComponent(url.slice(separator + 1));
};

export interface FakeOverlay {
  /** Window options the kit asked for (size, frameless, always-on-top, ...). */
  readonly options: OverlayWindowOptions;
  /** Panel document, decoded from the `data:` URL. */
  readonly html: () => string;
  /** Closes the window the way the user or the host would. */
  readonly close: () => void;
  readonly closeCount: () => number;
}

/** The optional app seams a test may provide. */
export type TestSeams = Partial<
  Pick<PluginContextDeps, "keys" | "playback" | "requests" | "transport">
>;

export interface TestContext {
  readonly ctx: PluginContext;
  readonly stateStore: LoungeStore;
  readonly overlays: readonly FakeOverlay[];
  readonly cleanup: () => Promise<void>;
}

/** Builds one plugin context; the caller must `cleanup()` when done. */
export const createTestContext = async (
  definition: PluginDefinition,
  seams: TestSeams = {}
): Promise<TestContext> => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "lounge-plugin-sleep-timer-test-")
  );
  const configStore = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });
  const stateStore = createLoungeStore();
  const overlays: FakeOverlay[] = [];

  const factory: OverlayWindowFactory = (options) => {
    const loaded: string[] = [];
    let closeCount = 0;
    let closeWindow: () => void = noop;
    overlays.push({
      close: () => {
        closeWindow();
      },
      closeCount: () => closeCount,
      html: () => decodeDataUrl(loaded.at(-1)),
      options,
    });

    return {
      close: () => {
        closeWindow = () => {
          closeCount += 1;
        };
        closeWindow();
      },
      focus: noop,
      loadURL: (url) => {
        loaded.push(url);
        return Promise.resolve();
      },
      webContents: { setWindowOpenHandler: noop },
    };
  };

  const ctx = createPluginContext(definition, {
    configStore,
    overlays: createOverlayService(factory),
    stateStore,
    ...seams,
  });

  return {
    cleanup: async () => {
      await configStore.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    ctx,
    overlays,
    stateStore,
  };
};
