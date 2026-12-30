/**
 * Test harness: a real plugin context around real stores, with recording page
 * and cookie seams.
 *
 * The kit's test-support is not public, so this rebuilds the small fakes from
 * the kit's public factories.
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
  SessionCookie,
} from "@lounge/plugin-kit";
import { createConfigStore, createSilentLogger } from "@lounge/store";

const noop = (): void => {
  // This plugin opens no overlay window.
};

const fakeOverlayWindow = () => ({
  close: noop,
  focus: noop,
  loadURL: () => Promise.resolve(),
  webContents: { setWindowOpenHandler: noop },
});

type FakeInject = NonNullable<PluginContextDeps["inject"]>;

export interface TestContext {
  readonly cleanup: () => Promise<void>;
  readonly cookies: SessionCookie[];
  readonly ctx: PluginContext;
  readonly scripts: string[];
}

const recordingInject = (
  scripts: string[]
): FakeInject & { readonly calls: number } => {
  const inject = {
    calls: 0,
    page: (script: string) => {
      inject.calls += 1;
      scripts.push(script);
      return Promise.resolve();
    },
  };
  return inject;
};

export const createTestContext = async (
  definition: PluginDefinition
): Promise<TestContext> => {
  const directory = await mkdtemp(
    path.join(tmpdir(), "lounge-plugin-country-charts-test-")
  );
  const configStore = await createConfigStore({
    directory,
    fileName: "config.json",
    logger: createSilentLogger(),
  });
  const stateStore = createLoungeStore();
  const scripts: string[] = [];
  const cookies: SessionCookie[] = [
    { name: "SAPISID", value: "test-sap" },
    { name: "SID", value: "test-sid" },
  ];
  const factory: OverlayWindowFactory = fakeOverlayWindow;

  const ctx = createPluginContext(definition, {
    configStore,
    cookies: { read: () => Promise.resolve(cookies) },
    inject: recordingInject(scripts),
    overlays: createOverlayService(factory),
    stateStore,
  });

  return {
    cleanup: async () => {
      await configStore.dispose();
      await rm(directory, { force: true, recursive: true });
    },
    cookies,
    ctx,
    scripts,
  };
};
