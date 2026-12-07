/**
 * Test harness: a real plugin context around real stores, with a fake page seam.
 *
 * The kit's own `test-support` directory is not part of its public exports, so
 * this file rebuilds what it needs from the kit's public factories: a real
 * `@lounge/store` config store in a temp directory, an overlay service that
 * records nothing (this plugin opens no panel), and the `inject` seam fake, which
 * is the only seam the plugin exists to call.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createLoungeStore } from "@lounge/core";
import { createOverlayService, createPluginContext } from "@lounge/plugin-kit";
import type {
  OverlayWindowFactory,
  PluginContext,
  PluginContextDeps,
  PluginDefinition,
} from "@lounge/plugin-kit";
import { createConfigStore, createSilentLogger } from "@lounge/store";

const noop = (): void => {
  // Deliberately empty: this plugin opens no overlay, so its factory is never
  // driven.
};

/** A window that records nothing: the plugin opens no overlay at all. */
const fakeOverlayWindow = () => ({
  close: noop,
  focus: noop,
  loadURL: () => Promise.resolve(),
  webContents: { setWindowOpenHandler: noop },
});

/** The app-provided page seam, as a test implements it. */
export type FakeInject = NonNullable<PluginContextDeps["inject"]>;

export interface TestContextOptions {
  /** `false` builds a context with no page seam at all, like a bare kit host. */
  readonly withInject?: boolean;
}

export interface TestContext {
  readonly ctx: PluginContext;
  /** Every script the plugin asked the page to run, in order. */
  readonly scripts: readonly string[];
  /** Every reload-hook toggle the plugin asked for, in order. */
  readonly autoReinject: readonly boolean[];
  readonly cleanup: () => Promise<void>;
}

/**
 * One recorded page seam; `page` resolves after recording.
 *
 * It mirrors the app's seam, which also remembers the last script per window and
 * offers `setAutoReinject`; recording the toggles is how the plugin's arm/disarm
 * contract is asserted without Electron.
 */
const recordingInject = (
  scripts: string[],
  autoReinject: boolean[]
): FakeInject & { readonly calls: number } => {
  const inject = {
    calls: 0,
    page: (script: string) => {
      inject.calls += 1;
      scripts.push(script);
      return Promise.resolve();
    },
    setAutoReinject: (enabled: boolean) => {
      autoReinject.push(enabled);
    },
  };
  return inject;
};

/** Builds one plugin context; the caller must `cleanup()` when done. */
export const createTestContext = async (
  definition: PluginDefinition,
  options: TestContextOptions = {}
): Promise<TestContext> => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "lounge-plugin-vim-mode-test-")
  );
  const configStore = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });
  const stateStore = createLoungeStore();
  const scripts: string[] = [];
  const autoReinject: boolean[] = [];
  const inject = recordingInject(scripts, autoReinject);
  const factory: OverlayWindowFactory = fakeOverlayWindow;

  const ctx = createPluginContext(definition, {
    configStore,
    inject: options.withInject === false ? undefined : inject,
    overlays: createOverlayService(factory),
    stateStore,
  });

  return {
    autoReinject,
    cleanup: async () => {
      await configStore.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    ctx,
    scripts,
  };
};
