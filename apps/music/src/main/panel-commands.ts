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
 * 4. every other action belongs to the plugin: its `handlePanelCommand` decides
 *    what the action means, and applies it with the same writers its component
 *    uses.
 *
 * Nothing here imports Electron, so the whole validation order is unit-testable,
 * and a rejection is always a throw: `main-bridge` turns it into the bridge's
 * `{ ok: false, error }` envelope rather than letting an untyped error cross the
 * boundary or, worse, silently doing nothing.
 */
import type { PluginCommand } from "@lounge/ipc";
import { pluginConfigWriteSchema } from "@lounge/ipc";
import channelDefaults, {
  handlePanelCommand as channelDefaultsCommand,
} from "@lounge/plugin-channel-defaults";
import type {
  PanelCommandHandler,
  PluginContext,
  PluginDefinition,
} from "@lounge/plugin-kit";
import pictureInPicture, {
  handlePanelCommand as pictureInPictureCommand,
} from "@lounge/plugin-picture-in-picture";
import playbackSpeed, {
  handlePanelCommand as playbackSpeedCommand,
} from "@lounge/plugin-playback-speed";
import preciseVolume, {
  handlePanelCommand as preciseVolumeCommand,
} from "@lounge/plugin-precise-volume";
import skipClipboard, {
  handlePanelCommand as skipClipboardCommand,
} from "@lounge/plugin-skip-clipboard";
import volumeStep, {
  handlePanelCommand as volumeStepCommand,
} from "@lounge/plugin-volume-step";

/** Action every registered plugin accepts: write one config path. */
export const SET_CONFIG_ACTION = "set-config";

/**
 * Panel command handler per first-party plugin, in registration order: one map,
 * every plugin that owns panel actions.
 *
 * A plugin that is not in here still accepts `set-config`; it just has no actions
 * of its own.
 */
export const panelCommandHandlers: ReadonlyMap<string, PanelCommandHandler> =
  new Map([
    [preciseVolume.id, preciseVolumeCommand],
    [skipClipboard.id, skipClipboardCommand],
    [channelDefaults.id, channelDefaultsCommand],
    [volumeStep.id, volumeStepCommand],
    [pictureInPicture.id, pictureInPictureCommand],
    [playbackSpeed.id, playbackSpeedCommand],
  ]);

/**
 * What {@link dispatchPanelCommand} needs to resolve one command.
 *
 * Injected as plain lookups so the validation order is testable without a
 * runtime, real stores or Electron.
 */
export interface PanelCommandTargets {
  /** Registered definition, or `undefined`. */
  readonly definition: (pluginId: string) => PluginDefinition | undefined;
  /** Whether the plugin is running right now. */
  readonly isEnabled: (pluginId: string) => boolean;
  /** The live context the plugin's component was built with. */
  readonly context: (pluginId: string) => PluginContext | undefined;
  /** The plugin's own panel-command handler, if it has one. */
  readonly handler: (pluginId: string) => PanelCommandHandler | undefined;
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
): void => {
  const { action, pluginId, value } = command;

  if (targets.definition(pluginId) === undefined) {
    return rejectCommand(`plugin "${pluginId}" is not registered`);
  }

  if (!targets.isEnabled(pluginId)) {
    return rejectCommand(`plugin "${pluginId}" is not enabled`);
  }

  const ctx = targets.context(pluginId);

  if (ctx === undefined) {
    return rejectCommand(`plugin "${pluginId}" has no active context`);
  }

  if (action === SET_CONFIG_ACTION) {
    const write = pluginConfigWriteSchema.safeParse(value);

    if (!write.success) {
      return rejectCommand(`action "${action}" needs { path, value }`);
    }

    // `ctx.set` re-validates the merged config against the plugin's schema.
    ctx.set(write.data.path, write.data.value);
    return;
  }

  const handler = targets.handler(pluginId);

  if (handler === undefined) {
    return rejectCommand(
      `plugin "${pluginId}" accepts no panel action "${action}"`
    );
  }

  handler(ctx, action, value);
};
