import { describe, expect, it, vi } from "vitest";

import { loadExtensions, parseExtensionPaths } from "./extensions";
import type { ExtensionLoader } from "./extensions";

const silentConsole = (): void => {
  vi.spyOn(console, "info").mockImplementation(() => null);
  vi.spyOn(console, "error").mockImplementation(() => null);
};

/** A loader that answers with a fixed id, or rejects for a named path. */
const loaderFor = (failing: readonly string[] = []): ExtensionLoader => ({
  loadExtension: (path: string) => {
    if (failing.includes(path)) {
      return Promise.reject(new Error(`cannot load ${path}`));
    }
    return Promise.resolve({ id: `id:${path}`, name: path, version: "1.0.0" });
  },
});

describe("parseExtensionPaths", () => {
  it("splits, trims and drops empty entries", () => {
    expect(parseExtensionPaths(" /a , /b ,, ")).toStrictEqual(["/a", "/b"]);
  });

  it("yields nothing for an unset or empty variable", () => {
    expect(parseExtensionPaths(undefined)).toStrictEqual([]);
    expect(parseExtensionPaths("")).toStrictEqual([]);
    expect(parseExtensionPaths(" , ")).toStrictEqual([]);
  });

  it("keeps a repeated path once, in first-seen order", () => {
    expect(parseExtensionPaths("/a,/b,/a")).toStrictEqual(["/a", "/b"]);
  });
});

describe("loadExtensions", () => {
  it("loads every path and reports it", async () => {
    silentConsole();
    const result = await loadExtensions(loaderFor(), ["/a", "/b"]);

    expect(result.loaded.map((extension) => extension.id)).toStrictEqual([
      "id:/a",
      "id:/b",
    ]);
    expect(result.failed).toStrictEqual([]);
  });

  it("keeps going and names the path that failed", async () => {
    silentConsole();
    const result = await loadExtensions(loaderFor(["/bad"]), [
      "/a",
      "/bad",
      "/c",
    ]);

    expect(result.loaded.map((extension) => extension.id)).toStrictEqual([
      "id:/a",
      "id:/c",
    ]);
    expect(result.failed.map((failure) => failure.path)).toStrictEqual([
      "/bad",
    ]);
  });
});
