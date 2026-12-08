/**
 * Plugin registry: id uniqueness, dependency resolution, cycle detection.
 *
 * Registration is order-sensitive on purpose: a plugin's dependencies must be
 * registered before it is. That turns a broken dependency declaration into a
 * loud startup error with the offending ids, instead of a plugin that silently
 * runs against a missing dependency.
 */
import { assertPluginId } from "@lounge/store";

import { assertKnownCapabilities } from "./capabilities";
import { PluginKitError } from "./errors";
import type { PluginDefinition } from "./types";

export interface PluginRegistry {
  register: (definition: PluginDefinition) => void;
  /** Registered definition, or `undefined`. */
  get: (id: string) => PluginDefinition | undefined;
  /** Definitions in registration order. */
  list: () => readonly PluginDefinition[];
  /** Direct dependency ids (empty when the plugin declares none). */
  dependencies: (id: string) => readonly string[];
}

const toPluginId = (id: string): string => {
  try {
    return assertPluginId(id);
  } catch {
    throw new PluginKitError(
      "invalid-id",
      `Invalid plugin id: "${id}" (expected /^[a-z0-9][a-z0-9._-]*$/i)`
    );
  }
};

/** Depth-first cycle search over registered edges; returns the cycle path. */
const findCycle = (
  startId: string,
  edges: ReadonlyMap<string, readonly string[]>
): readonly string[] | undefined => {
  const path: string[] = [];
  const inPath = new Set<string>();

  const visit = (id: string): readonly string[] | undefined => {
    const cycleStart = path.indexOf(id);
    if (cycleStart !== -1) {
      return [...path.slice(cycleStart), id];
    }
    if (inPath.has(id)) {
      return undefined;
    }
    inPath.add(id);
    path.push(id);
    for (const next of edges.get(id) ?? []) {
      const cycle = visit(next);
      if (cycle !== undefined) {
        return cycle;
      }
    }
    path.pop();
    inPath.delete(id);
    return undefined;
  };

  return visit(startId);
};

export const createPluginRegistry = (): PluginRegistry => {
  const definitions = new Map<string, PluginDefinition>();
  const edges = new Map<string, readonly string[]>();

  const register = (definition: PluginDefinition): void => {
    const id = toPluginId(definition.id);
    // A capability key the contract does not know is a typo, not a new feature:
    // ignore it and an injecting plugin would be labelled plain.
    assertKnownCapabilities(definition);
    if (definitions.has(id)) {
      throw new PluginKitError(
        "duplicate-id",
        `Plugin "${id}" is already registered`
      );
    }

    const dependencies = (definition.dependencies ?? []).map(toPluginId);
    for (const dependency of dependencies) {
      if (dependency === id) {
        throw new PluginKitError(
          "dependency-cycle",
          `Plugin "${id}" depends on itself`
        );
      }
      if (!definitions.has(dependency)) {
        throw new PluginKitError(
          "unknown-dependency",
          `Plugin "${id}" depends on unregistered plugin "${dependency}"; register dependencies first`
        );
      }
    }

    definitions.set(id, definition);
    edges.set(id, dependencies);

    const cycle = findCycle(id, edges);
    if (cycle !== undefined) {
      definitions.delete(id);
      edges.delete(id);
      throw new PluginKitError(
        "dependency-cycle",
        `Dependency cycle detected: ${cycle.join(" -> ")}`
      );
    }
  };

  const get = (id: string): PluginDefinition | undefined => definitions.get(id);

  const list = (): readonly PluginDefinition[] => [...definitions.values()];

  const dependencies = (id: string): readonly string[] => {
    const found = edges.get(id);
    if (found === undefined) {
      throw new PluginKitError(
        "unknown-plugin",
        `Plugin "${id}" is not registered`
      );
    }
    return found;
  };

  return { dependencies, get, list, register };
};
