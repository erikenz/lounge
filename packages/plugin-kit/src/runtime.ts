/**
 * Plugin runtime: enable / disable plugins, own their disposables.
 *
 * Enabling is a runtime operation (no restart): the component runs, overlays
 * open, dependencies are enabled first. Disabling is total: executed disposers
 * run in reverse order, the plugin's overlay windows close, and the plugin's id
 * leaves the persisted enable list.
 *
 * Hot-reloading plugin *code* is out of scope for this stage; a plugin is
 * loaded once and enabled/disabled as a unit.
 */
import type { LoungeStore } from "@lounge/core";
import type { ConfigStore } from "@lounge/store";

import { createPluginContext } from "./context";
import type { PluginContextFactory } from "./context";
import { PluginKitError } from "./errors";
import { createOverlayService } from "./overlay";
import type {
  OverlayGeometryStore,
  OverlayService,
  OverlayWindowFactory,
} from "./overlay";
import type { PluginDefinition, PluginDisposer } from "./types";

/**
 * Plugin config slot holding the persisted enable list.
 *
 * The app restores the user's selection by reading it and calling `enable` for
 * each id (see `readEnabledPluginIds`).
 */
export const ENABLED_PLUGINS_CONFIG_ID = "plugin-kit";

/** Minimal registry shape the runtime needs (structurally a `PluginRegistry`). */
export interface PluginRegistryLike {
  readonly get: (id: string) => PluginDefinition | undefined;
  readonly dependencies: (id: string) => readonly string[];
}

export interface PluginRuntimeOptions {
  readonly registry: PluginRegistryLike;
  readonly configStore: ConfigStore;
  readonly stateStore: LoungeStore;
  /** App wiring for real windows; without it `ctx.overlay` throws. */
  readonly overlayFactory?: OverlayWindowFactory;
  /** Override context construction (tests, or an app-specific context). */
  readonly ctxFactory?: PluginContextFactory;
  /** Called for overlay load failures; defaults to `console.error`. */
  readonly onOverlayError?: (error: unknown, name: string) => void;
  /** Remembers overlay positions/sizes across launches; the app owns storage. */
  readonly overlayGeometryStore?: OverlayGeometryStore;
}

export interface PluginRuntime {
  /** Enable a plugin and, first, its dependencies. Idempotent. */
  readonly enable: (id: string) => Promise<void>;
  /**
   * Disable a plugin; no-op when it is not enabled.
   *
   * A disable that lands while the same plugin is still starting is ignored —
   * the plugin ends up enabled and can be disabled again once it settles.
   */
  readonly disable: (id: string) => void;
  /** Ids that are running now, in enable order. */
  readonly enabled: () => readonly string[];
  /** Tear everything down. The persisted enable list is left untouched. */
  readonly dispose: () => void;
}

const unavailableOverlayFactory: OverlayWindowFactory = () => {
  throw new PluginKitError(
    "overlay-unavailable",
    "No overlay window factory was injected; ctx.overlay is unavailable"
  );
};

/** One throwing teardown is logged with its plugin; it never escapes. */
const reportTeardownError = (pluginId: string, error: unknown): void => {
  console.error("[plugin-kit] plugin teardown failed", { error, pluginId });
};

/** Read the persisted enable list (empty when nothing was ever enabled). */
export const readEnabledPluginIds = (
  configStore: ConfigStore
): readonly string[] => {
  const stored = configStore.getPluginConfig(ENABLED_PLUGINS_CONFIG_ID);
  if (typeof stored !== "object" || stored === null) {
    return [];
  }
  const { enabled } = stored as { enabled?: unknown };
  return Array.isArray(enabled)
    ? enabled.filter((id): id is string => typeof id === "string")
    : [];
};

export const createPluginRuntime = (
  options: PluginRuntimeOptions
): PluginRuntime => {
  const { configStore, registry, stateStore } = options;
  const overlays: OverlayService = createOverlayService(
    options.overlayFactory ?? unavailableOverlayFactory,
    {
      ...(options.onOverlayError === undefined
        ? {}
        : { onLoadError: options.onOverlayError }),
      ...(options.overlayGeometryStore === undefined
        ? {}
        : { geometryStore: options.overlayGeometryStore }),
    }
  );
  const ctxFactory = options.ctxFactory ?? createPluginContext;

  let order: readonly string[] = [];
  const disposers = new Map<string, readonly PluginDisposer[]>();
  const starting = new Map<string, Promise<void>>();
  let disposed = false;

  const persist = (): void => {
    configStore.setPluginConfig(ENABLED_PLUGINS_CONFIG_ID, {
      enabled: [...order],
    });
  };

  const assertActive = (): void => {
    if (disposed) {
      throw new PluginKitError("disposed", "Plugin runtime has been disposed");
    }
  };

  /**
   * Run a plugin's disposers in reverse and close its overlays.
   *
   * Each disposer is isolated: a broken teardown must not starve the ones after
   * it, and the overlay close runs in a `finally` so a misbehaving plugin can
   * never leave a ghost window behind. Never throws, which is what makes `disable`
   * and `dispose` total.
   */
  const runDisposers = (id: string): void => {
    const pending = disposers.get(id) ?? [];
    disposers.delete(id);
    try {
      // Reverse order: teardown mirrors setup.
      for (const dispose of pending.toReversed()) {
        try {
          dispose();
        } catch (error) {
          reportTeardownError(id, error);
        }
      }
    } finally {
      // Always, even when a disposer above threw: the list is already gone, so
      // nothing would ever retry this, and the window would stay up forever.
      try {
        overlays.closeAllFor(id);
      } catch (error) {
        reportTeardownError(id, error);
      }
    }
  };

  const activate = async (definition: PluginDefinition): Promise<void> => {
    const dependencies = registry.dependencies(definition.id);
    // Dependencies are independent of each other, so enabling them in parallel
    // is fine and keeps the enable path free of sequential awaits.
    await Promise.all(dependencies.map((dependency) => enable(dependency)));

    const ctx = ctxFactory(definition, { configStore, overlays, stateStore });
    const disposables: PluginDisposer[] = [];
    // Booked before setup so a throw below rolls back through the same isolated
    // path; the array is filled through the reference kept here.
    disposers.set(definition.id, disposables);

    try {
      const disposer = definition.component?.(ctx);
      if (typeof disposer === "function") {
        disposables.push(disposer);
      }
      await definition.overlay?.(ctx);
    } catch (error) {
      runDisposers(definition.id);
      throw error;
    }

    order = [...order, definition.id];
    persist();
  };

  const enable = async (id: string): Promise<void> => {
    assertActive();
    const definition = registry.get(id);
    if (definition === undefined) {
      throw new PluginKitError(
        "unknown-plugin",
        `Plugin "${id}" is not registered`
      );
    }
    if (order.includes(id)) {
      return;
    }
    const inFlight = starting.get(id);
    if (inFlight !== undefined) {
      await inFlight;
      return;
    }

    const task = activate(definition);
    starting.set(id, task);
    try {
      await task;
    } finally {
      starting.delete(id);
    }
  };

  const disable = (id: string): void => {
    if (starting.has(id) || !order.includes(id)) {
      return;
    }
    runDisposers(id);
    order = order.filter((entry) => entry !== id);
    persist();
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const id of order.toReversed()) {
      runDisposers(id);
    }
    order = [];
  };

  return {
    disable,
    dispose,
    enable,
    enabled: () => [...order],
  };
};
