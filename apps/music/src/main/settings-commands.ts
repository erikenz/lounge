/**
 * Settings commands: the main-process half of the settings window's input.
 *
 * The window sends one of three intents — enable a plugin, disable it, or write
 * one of its config paths. This module turns that into runtime and config work:
 *
 * 1. the id must be a registered first-party plugin (so an unknown id is refused
 *    before the runtime is touched),
 * 2. `enable` / `disable` are the kit runtime's own operations, refused when the
 *    plugin is already in the state asked for instead of silently doing nothing,
 * 3. `set-config` writes through that plugin's real `ctx.set`, so the plugin's
 *    config schema stays the only validator of the value and the config path.
 *
 * `enable` on a plugin that declares DOM injection additionally requires the
 * `confirmedWarning` flag: the settings window asks for that second click
 * (`renderer/settings/enabling.ts`) and reports it here, but the consent itself
 * is enforced here rather than trusted from the window — DECISIONS entry 12
 * makes the warning a precondition of enabling, and a document that invokes
 * `settings-command` directly never showed one.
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
import { injectsIntoPage } from "@lounge/plugin-kit";
import type { PluginContext, PluginDefinition } from "@lounge/plugin-kit";

/** Action that writes one plugin-scoped config path. */
export const SET_CONFIG_ACTION = "set-config";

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
    return rejectCommand(`action "${SET_CONFIG_ACTION}" needs { path, value }`);
  }

  const ctx = targets.context(pluginId);

  if (ctx === undefined) {
    return rejectCommand(`plugin "${pluginId}" has no active context`);
  }

  // `ctx.set` re-validates the path and the merged config against the plugin's
  // own schema, so a rejected value never reaches the config store.
  ctx.set(configPath, value);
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
    default: {
      // Unreachable: the wire schema enumerates the actions.
      return rejectCommand(`unknown settings action "${String(action)}"`);
    }
  }
};
