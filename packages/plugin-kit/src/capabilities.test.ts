import { describe, expect, it } from "vitest";

import {
  assertKnownCapabilities,
  INJECTION_WARNING,
  injectsIntoPage,
} from "./capabilities";
import { PluginKitError } from "./errors";
import { createPluginRegistry } from "./registry";
import type { PluginCapabilities, PluginDefinition } from "./types";

const definition = (capabilities?: PluginCapabilities): PluginDefinition => ({
  id: "capability-fixture",
  name: "Capability fixture",
  ...(capabilities === undefined ? {} : { capabilities }),
});

const codeOf = (run: () => void): string | undefined => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof PluginKitError ? error.code : undefined;
  }
};

describe("plugin capabilities", () => {
  it("defaults to no capability at all", () => {
    const definitionWithout = definition();

    expect(definitionWithout.capabilities).toBeUndefined();
    expect(injectsIntoPage(definitionWithout)).toBe(false);
  });

  it("accepts a declared DOM-injection capability", () => {
    const injecting = definition({ dom: true });

    expect(injectsIntoPage(injecting)).toBe(true);
    expect(assertKnownCapabilities(injecting)).toBe(injecting.capabilities);
  });

  it("treats an explicit dom: false as no injection", () => {
    expect(injectsIntoPage(definition({ dom: false }))).toBe(false);
  });

  it("rejects a capability key the contract does not know", () => {
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the capability key is deliberately one the contract does not declare; that is the case under test.
    const unknown = {
      id: "typo",
      name: "Typo",
      // A typo must not read as "no injection" and be labelled plain.
      capabilities: { DOM: true },
    } as unknown as PluginDefinition;

    expect(codeOf(() => assertKnownCapabilities(unknown))).toBe(
      "unknown-capability"
    );
  });

  it("refuses to register a definition with an unknown capability", () => {
    const registry = createPluginRegistry();
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: same deliberate typo as above, now through the registry's own gate.
    const unknown = {
      id: "typo",
      name: "Typo",
      capabilities: { network: true },
    } as unknown as PluginDefinition;

    expect(
      codeOf(() => {
        registry.register(unknown);
      })
    ).toBe("unknown-capability");
    expect(registry.list()).toStrictEqual([]);
  });

  it("registers a declared capability without gating anything", () => {
    const registry = createPluginRegistry();
    const injecting = definition({ dom: true });

    registry.register(injecting);

    expect(registry.get(injecting.id)).toBe(injecting);
    expect(injectsIntoPage(injecting)).toBe(true);
    expect(INJECTION_WARNING).toContain("Injects into the page");
  });
});
