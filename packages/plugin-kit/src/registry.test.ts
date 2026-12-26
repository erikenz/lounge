import { describe, expect, it } from "vitest";

import { PluginKitError } from "./errors";
import { createPluginRegistry } from "./registry";
import type { PluginDefinition } from "./types";

const plugin = (
  id: string,
  dependencies?: readonly string[]
): PluginDefinition => ({
  description: `${id} description`,
  id,
  name: id,
  ...(dependencies === undefined ? {} : { dependencies }),
});

const codeOf = (run: () => void): string | undefined => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof PluginKitError ? error.code : undefined;
  }
};

describe("plugin registry", () => {
  it("registers definitions and lists them in registration order", () => {
    const registry = createPluginRegistry();
    registry.register(plugin("editor"));
    registry.register(plugin("overlay-clock"));

    expect(registry.get("editor")?.name).toBe("editor");
    expect(registry.list().map((definition) => definition.id)).toStrictEqual([
      "editor",
      "overlay-clock",
    ]);
    expect(registry.get("missing")).toBeUndefined();
  });

  it("rejects a duplicate id", () => {
    const registry = createPluginRegistry();
    registry.register(plugin("editor"));

    expect(
      codeOf(() => {
        registry.register(plugin("editor"));
      })
    ).toBe("duplicate-id");
  });

  it("rejects an id the config store could not persist", () => {
    const registry = createPluginRegistry();

    expect(
      codeOf(() => {
        registry.register(plugin("../escape"));
      })
    ).toBe("invalid-id");
  });

  it("rejects a dependency that is not registered yet", () => {
    const registry = createPluginRegistry();

    expect(
      codeOf(() => {
        registry.register(plugin("karaoke", ["lyrics"]));
      })
    ).toBe("unknown-dependency");
  });

  it("rejects a plugin that depends on itself", () => {
    const registry = createPluginRegistry();

    expect(
      codeOf(() => {
        registry.register(plugin("karaoke", ["karaoke"]));
      })
    ).toBe("dependency-cycle");
  });

  it("reports declared dependencies and defaults to none", () => {
    const registry = createPluginRegistry();
    registry.register(plugin("lyrics"));
    registry.register(plugin("karaoke", ["lyrics"]));

    expect(registry.dependencies("karaoke")).toStrictEqual(["lyrics"]);
    expect(registry.dependencies("lyrics")).toStrictEqual([]);
    expect(codeOf(() => registry.dependencies("missing"))).toBe(
      "unknown-plugin"
    );
  });
});
