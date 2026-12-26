import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { injectsIntoPage } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

// `firstPartyPluginDefinitions` lives in Electron glue, so the module needs the
// same statics mocked as `plugins.test.ts` does. Nothing here constructs a
// window.
const electron = vi.hoisted(() => ({ windows: [] as unknown[] }));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- partial module double: the `import()` form types the factory against the full module and rejects these intentional partial mocks.
vi.mock("electron", () => {
  const reason = "this test never creates a window";
  const BrowserWindow = () => {
    throw new Error(reason);
  };
  Object.assign(BrowserWindow, {
    getAllWindows: () => electron.windows,
  });
  return {
    BrowserWindow,
    globalShortcut: { register: () => false, unregister: () => null },
  };
});

const { firstPartyPluginDefinitions } = await import("./plugins");

/**
 * The declaration half of the DOM-injection rule is enforced by review, so it
 * can rot: a
 * plugin that starts writing into the music page without declaring
 * `capabilities.dom` would silently bypass the injection-consent flow. This is
 * the crude guard the issue asks for: read each plugin's source and require the
 * definition to declare `dom` when the one sanctioned way to touch the page
 * (`inject.page`) appears in it.
 *
 * Known limits, on purpose: it cannot see DOM writes done without `inject.page`
 * (there is no other sanctioned seam, so that would itself be a review
 * failure), and it only reads first-party source under `plugins/` in the
 * checkout.
 */

/** Plugin id -> its source directory under plugins/{shared,music,watch}. */
const pluginSources = (): Map<string, string> => {
  const repoRoot = path.join(import.meta.dirname, "..", "..", "..", "..");
  const pluginsRoot = path.join(repoRoot, "plugins");
  const sources = new Map<string, string>();
  for (const group of ["shared", "music", "watch"]) {
    const groupDir = path.join(pluginsRoot, group);
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        sources.set(entry.name, path.join(groupDir, entry.name, "src"));
      }
    }
  }
  return sources;
};

/** Synchronous reads are fine here: the source tree is small and local. */
const pluginSourceDirs = pluginSources();

const sourceUsesPageInjection = (pluginId: string): boolean => {
  // Plugin ids match their directory names under plugins/{shared,music,watch};
  // a drift fails loudly instead of silently skipping the plugin.
  const sourceDir = pluginSourceDirs.get(pluginId);
  if (sourceDir === undefined) {
    throw new Error(`no plugin source directory for "${pluginId}"`);
  }
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const entryPath = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(entryPath) : [entryPath];
    });
  return walk(sourceDir)
    .filter((file) => file.endsWith(".ts"))
    .some((file) => readFileSync(file, "utf-8").includes("inject.page"));
};

describe("plugin DOM-capability honesty", () => {
  it("every plugin whose source uses inject.page declares capabilities.dom", () => {
    for (const definition of firstPartyPluginDefinitions) {
      const injects = sourceUsesPageInjection(definition.id);

      expect(
        injectsIntoPage(definition),
        `${definition.id} ${injects ? "calls inject.page but does not declare capabilities.dom" : "declares capabilities.dom without calling inject.page in its source"}`
      ).toBe(injects);
    }
  });
});
