/**
 * Settings commands: the main-process half of the in-page settings dialog's
 * input.
 *
 * The dialog sends one of five intents — enable a plugin, disable it, write one
 * of its config paths, reset its settings, or open its panel. This module turns
 * that into runtime and config work:
 *
 * 1. the id must be a registered first-party plugin (so an unknown id is refused
 *    before the runtime is touched),
 * 2. `enable` / `disable` are the kit runtime's own operations, refused when the
 *    plugin is already in the state asked for instead of silently doing nothing,
 * 3. `set-config` writes through that plugin's real `ctx.set`, so the plugin's
 *    config schema stays the only validator of the value and the config path,
 * 4. `reset-config` writes each settings field back to its schema default
 *    through that same `ctx.set` when the plugin is running, and rebuilds and
 *    validates the stored document with the same schema when it is off,
 * 5. `open-panel` opens the plugin's own panel through its `openPanel` opener,
 *    only while the plugin is enabled and owns a panel (the dialog hides the
 *    button otherwise, and main re-checks it here).
 *
 * `enable` on a plugin that declares DOM injection additionally requires the
 * `confirmedWarning` flag: the settings dialog asks for that second click
 * (`page-world/settings-model.ts`) and reports it here, but the consent itself is
 * enforced here rather than trusted from the dialog — the warning is a
 * precondition of enabling, and a caller that invokes `settings-command`
 * directly without confirming is refused.
 *
 * Nothing here imports Electron, so the whole validation order is unit-testable,
 * and a rejection is always a throw: `main-bridge` turns it into the bridge's
 * `{ ok: false, error }` envelope rather than letting an untyped error cross the
 * boundary.
 *
 * Deliberately *not* routed through the plugin's `handlePanelCommand`: those
 * handlers own the plugin's own named panel actions, while `set-config` is the
 * generic path `panel-commands` already applies with `ctx.set`.
 */
import type { SettingsCommand } from "@lounge/ipc";
import {
  injectsIntoPage,
  parsePluginConfig,
  readSettingsDefaults,
  splitPluginConfigPath,
  writePluginConfigPath,
} from "@lounge/plugin-kit";
import type { PluginContext, PluginDefinition } from "@lounge/plugin-kit";
import type { JsonValue } from "@lounge/store";

/** Action that writes one plugin-scoped config path. */
export const SET_CONFIG_ACTION = "set-config";

/** Action that writes every settings field back to its schema default. */
export const RESET_CONFIG_ACTION = "reset-config";

/**
 * The config-store slice reset needs for a plugin that is not running.
 *
 * Typed structurally like the snapshot reader so a test needs a two-method fake
 * and the real `ConfigStore` passes unchanged.
 */
export interface PluginConfigStore {
  readonly getPluginConfig: (pluginId: string) => JsonValue | undefined;
  readonly setPluginConfig: (pluginId: string, value: JsonValue) => unknown;
}

/**
 * What {@link dispatchSettingsCommand} needs to resolve one command.
 *
 * Injected as plain lookups so the validation order is testable without a
 * runtime, real stores or Electron.
 */
export interface SettingsCommandTargets {
  /** Registered definition, or `undefined`. */
  readonly definition: (pluginId: string) => PluginDefinition | undefined;
  /** Whether the plugin is running right now. */
  readonly isEnabled: (pluginId: string) => boolean;
  /** The live context the plugin's component was built with. */
  readonly context: (pluginId: string) => PluginContext | undefined;
  /** `runtime.enable`; idempotent, so it is only called when the plugin is off. */
  readonly enable: (pluginId: string) => Promise<void>;
  /** `runtime.disable`; a no-op on an already disabled plugin. */
  readonly disable: (pluginId: string) => void;
  /** The plugin-config store, for resetting a plugin with no active context. */
  readonly configStore: PluginConfigStore;
}

/** Rejection with a message the bridge envelope carries back to the window. */
const rejectCommand = (message: string): never => {
  throw new Error(message);
};

const applySetConfig = (
  targets: SettingsCommandTargets,
  command: SettingsCommand
): void => {
  const { path: configPath, pluginId, value } = command;

  if (configPath === undefined || value === undefined) {
    rejectCommand(`action "${SET_CONFIG_ACTION}" needs { path, value }`);
    return;
  }

  const ctx = targets.context(pluginId);

  if (ctx === undefined) {
    rejectCommand(`plugin "${pluginId}" has no active context`);
    return;
  }

  // `ctx.set` re-validates the path and the merged config against the plugin's
  // own schema, so a rejected value never reaches the config store.
  ctx.set(configPath, value);
};

/** A stored plugin config as a plain object, or an empty base to build on. */
const asConfigRecord = (
  value: JsonValue | undefined
): Record<string, JsonValue> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return value;
};

const applyResetConfig = (
  targets: SettingsCommandTargets,
  definition: PluginDefinition,
  pluginId: string
): void => {
  if (definition.config?.schema === undefined) {
    rejectCommand(`plugin "${pluginId}" declares no config schema`);
    return;
  }

  const defaults = readSettingsDefaults(definition);
  const entries = Object.entries(defaults);
  const ctx = targets.context(pluginId);

  if (ctx !== undefined) {
    // Running plugin: each default goes through the plugin's own `ctx.set`, so
    // its schema validates the merged document and its `onConfigChange`
    // listeners react exactly as they do to any other config write.
    for (const [path, value] of entries) {
      ctx.set(path, value);
    }
    return;
  }

  // No active context (the plugin is off): rebuild the stored document and run
  // it through the same plugin schema `ctx.set` uses, so the store agrees
  // without inventing a second validation path.
  let candidate = asConfigRecord(targets.configStore.getPluginConfig(pluginId));
  for (const [path, value] of entries) {
    candidate = writePluginConfigPath(
      candidate,
      splitPluginConfigPath(path),
      value
    );
  }
  const validated = parsePluginConfig(pluginId, definition.config, candidate);
  targets.configStore.setPluginConfig(pluginId, validated);
};

/**
 * Resolves one settings command to its plugin and applies it.
 *
 * The wire schema has already guaranteed the envelope (`action` from a fixed set,
 * a non-empty `pluginId`, an optional JSON `value`). What it cannot know is
 * decided here: whether the id exists, whether enable/disable are already
 * satisfied, and whether the config write survives the plugin's schema.
 */
export const dispatchSettingsCommand = async (
  targets: SettingsCommandTargets,
  command: SettingsCommand
): Promise<void> => {
  const { action, pluginId } = command;
  const definition = targets.definition(pluginId);

  if (definition === undefined) {
    return rejectCommand(`plugin "${pluginId}" is not registered`);
  }

  switch (action) {
    case "enable": {
      // Already running: nothing to do, and no second component run.
      if (targets.isEnabled(pluginId)) {
        return;
      }
      // The warning is a precondition, not a formality: an injecting plugin is
      // enabled only by a caller that says the user saw it.
      if (injectsIntoPage(definition) && command.confirmedWarning !== true) {
        return rejectCommand(
          `plugin "${pluginId}" injects into the page and needs the warning confirmed before it is enabled`
        );
      }
      await targets.enable(pluginId);
      return;
    }
    case "disable": {
      if (!targets.isEnabled(pluginId)) {
        return rejectCommand(`plugin "${pluginId}" is not enabled`);
      }
      targets.disable(pluginId);
      return;
    }
    case SET_CONFIG_ACTION: {
      applySetConfig(targets, command);
      return;
    }
    case RESET_CONFIG_ACTION: {
      applyResetConfig(targets, definition, pluginId);
      return;
    }
    case "open-panel": {
      if (definition.openPanel === undefined) {
        return rejectCommand(`plugin "${pluginId}" owns no panel`);
      }
      if (!targets.isEnabled(pluginId)) {
        return rejectCommand(`plugin "${pluginId}" is not enabled`);
      }
      const ctx = targets.context(pluginId);
      if (ctx === undefined) {
        return rejectCommand(`plugin "${pluginId}" has no active context`);
      }
      try {
        definition.openPanel(ctx);
      } catch (error: unknown) {
        return rejectCommand(
          `panel open failed for "${pluginId}": ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
      return;
    }
    default: {
      // Unreachable: the wire schema enumerates the actions.
      return rejectCommand(`unknown settings action "${String(action)}"`);
    }
  }
};
