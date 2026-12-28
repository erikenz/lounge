/**
 * Panel commands: the main-process half of the overlay panel's input channel.
 *
 * A panel is a `data:` document in its own window. It reaches main through the
 * same preload bridge the music page uses, sending `{ pluginId, action, value }`
 * on the `plugin-command` channel. This module turns that into a plugin write:
 *
 * 1. the id must be a registered first-party plugin,
 * 2. the plugin must be enabled (a panel only exists while it is),
 * 3. `set-config` is generic — the plugin's own config schema validates the
 *    merged document inside `ctx.set`,
 * 4. every other action belongs to the plugin: the `handlePanelCommand` its
 *    definition declares decides what the action means, and applies it with the
 *    same writers its component uses.
 *
 * That handler comes off the registered {@link PluginDefinition}, so this module
 * keeps no table of plugin ids and imports no plugin package: a new panel action
 * ships with its plugin and nothing app-side has to be kept in step.
 *
 * Nothing here imports Electron, so the whole validation order is unit-testable,
 * and a rejection is always a throw: `main-bridge` turns it into the bridge's
 * `{ ok: false, error }` envelope rather than letting an untyped error cross the
 * boundary or, worse, silently doing nothing.
 */
import type { PluginCommand } from "@lounge/ipc";
import { pluginConfigWriteSchema } from "@lounge/ipc";
import type {
  PanelCommandResult,
  PluginContext,
  PluginDefinition,
} from "@lounge/plugin-kit";

/** Action every registered plugin accepts: write one config path. */
export const SET_CONFIG_ACTION = "set-config";

/**
 * What {@link dispatchPanelCommand} needs to resolve one command.
 *
 * Injected as plain lookups so the validation order is testable without a
 * runtime, real stores or Electron.
 */
export interface PanelCommandTargets {
  /** Registered definition, or `undefined`. Its handler is the plugin's own. */
  readonly definition: (pluginId: string) => PluginDefinition | undefined;
  /** Whether the plugin is running right now. */
  readonly isEnabled: (pluginId: string) => boolean;
  /** The live context the plugin's component was built with. */
  readonly context: (pluginId: string) => PluginContext | undefined;
}

/** Rejection with a message the bridge envelope carries back to the panel. */
const rejectCommand = (message: string): never => {
  throw new Error(message);
};

/**
 * Resolves one panel command to its plugin and applies it.
 *
 * The wire schema has already guaranteed the envelope (two non-empty strings and
 * an optional JSON value). Everything the bridge cannot know is decided here:
 * an unregistered id, a disabled plugin, a malformed `set-config` value, a
 * plugin with no handler for the action, and — through `ctx.set` — a value the
 * plugin's own config schema refuses.
 */
export const dispatchPanelCommand = (
  targets: PanelCommandTargets,
  command: PluginCommand
): PanelCommandResult => {
  const { action, pluginId, value } = command;

  const definition = targets.definition(pluginId);

  if (definition === undefined) {
    rejectCommand(`plugin "${pluginId}" is not registered`);
    return;
  }

  if (!targets.isEnabled(pluginId)) {
    rejectCommand(`plugin "${pluginId}" is not enabled`);
    return;
  }

  const ctx = targets.context(pluginId);

  if (ctx === undefined) {
    rejectCommand(`plugin "${pluginId}" has no active context`);
    return;
  }

  if (action === SET_CONFIG_ACTION) {
    const write = pluginConfigWriteSchema.safeParse(value);

    if (!write.success) {
      rejectCommand(`action "${action}" needs { path, value }`);
      return;
    }

    // `ctx.set` re-validates the merged config against the plugin's schema.
    ctx.set(write.data.path, write.data.value);
    return undefined;
  }

  const handler = definition.handlePanelCommand;

  if (handler === undefined) {
    rejectCommand(`plugin "${pluginId}" accepts no panel action "${action}"`);
    return;
  }

  // SAFETY: the handler contract is documented on PanelCommandResult; the
  // handler type stays `unknown` so sync plugin chains do not become
  // Promise-returning call sites for no-floating-promises.
  return handler(ctx, action, value) as PanelCommandResult;
};
