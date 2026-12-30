import type { z } from "zod";

import { createFailure, IpcBridgeError } from "./errors";
import {
  appCommandSchema,
  appStateSchema,
  playbackCommandSchema,
  pluginCommandResponseSchema,
  pluginCommandSchema,
  pluginStateSchema,
  settingsCommandSchema,
  settingsDialogCommandSchema,
  stateSnapshotSchema,
  subscriptionCommandSchema,
  themeStateSchema,
  transportCommandSchema,
  updateCommandSchema,
  updateStateSchema,
  updateToastCommandSchema,
  videoEventSchema,
  videoHealthSchema,
} from "./schemas";

/** Which side of the process boundary may originate a message. */
export type IpcDirection = "main->renderer" | "renderer->main";

/**
 * One entry of a channel registry.
 *
 * `payload` is always validated on the receiving side. `response` is only
 * meaningful for `renderer->main` channels that answer an `invoke`; when it is
 * absent the caller receives `undefined` and any handler return value is
 * discarded.
 */
export interface ChannelDefinition {
  readonly channel: string;
  readonly direction: IpcDirection;
  readonly payload: z.ZodType;
  readonly response?: z.ZodType;
}

/** A plain, frozen `channel name -> definition` map. */
export type ChannelRegistry = Readonly<Record<string, ChannelDefinition>>;

/** The registry type produced by {@link defineChannels}. */
export type RegistryOf<TDefinitions extends readonly ChannelDefinition[]> = {
  readonly [TChannel in TDefinitions[number]["channel"]]: Extract<
    TDefinitions[number],
    { readonly channel: TChannel }
  >;
};

/** The validated payload type of one channel definition. */
export type PayloadOf<TDefinition> = TDefinition extends {
  readonly payload: infer TSchema extends z.ZodType;
}
  ? z.infer<TSchema>
  : never;

/** The validated response type of one channel definition (`undefined` if none). */
export type ResponseOf<TDefinition> = TDefinition extends {
  readonly response: infer TSchema extends z.ZodType;
}
  ? z.infer<TSchema>
  : undefined;

/** Channel names a renderer may `invoke`. */
export type InvocableChannelKeys<TRegistry extends ChannelRegistry> = {
  [TChannel in keyof TRegistry]: TRegistry[TChannel] extends {
    readonly direction: "renderer->main";
  }
    ? TChannel
    : never;
}[keyof TRegistry];

/** Channel names a renderer may subscribe to. */
export type SubscribableChannelKeys<TRegistry extends ChannelRegistry> = {
  [TChannel in keyof TRegistry]: TRegistry[TChannel] extends {
    readonly direction: "main->renderer";
  }
    ? TChannel
    : never;
}[keyof TRegistry];

/**
 * Turns a definition list into a frozen registry keyed by channel name.
 *
 * Both sides of the bridge take the registry as their only source of truth, so
 * a channel that is not in here cannot be invoked, subscribed to or sent on.
 * Duplicate names are refused at definition time rather than letting the last
 * one win silently.
 */
export const defineChannels = <
  const TDefinitions extends readonly ChannelDefinition[],
>(
  definitions: TDefinitions
): RegistryOf<TDefinitions> => {
  const registry: Record<string, ChannelDefinition> = {};

  for (const definition of definitions) {
    if (definition.channel in registry) {
      throw new IpcBridgeError(
        createFailure(
          "duplicate-channel",
          definition.channel,
          `Channel "${definition.channel}" is defined more than once.`
        )
      );
    }

    registry[definition.channel] = definition;
  }

  return Object.freeze(registry) as RegistryOf<TDefinitions>;
};

/**
 * The stage-2 channel set.
 *
 * `video-event` and `video-health` are one-way reports from the injected
 * renderer script. `state-snapshot` is the single push channel from main to the
 * renderer; it carries the whole state object rather than a delta so a late
 * subscriber converges on the first message it receives. `playback-command` is
 * the return trip for the renderer's own `<video>` element: a transport request
 * from main, applied by the hook without touching the page's UI. `transport-command`
 * is the same return trip through the page's own media session instead of the
 * element: play/pause/next/previous land on the handler YouTube Music already
 * registered, so the page moves itself. `plugin-command`
 * is the same return trip for plugin overlay panels: a panel asks main to act on
 * its plugin, and the plugin's own handler decides what that means.
 *
 * The settings group is a second, narrower conversation: `settings-command` is
 * the in-page settings dialog asking main to enable/disable a plugin, write one
 * config path, reset its settings to schema defaults or open its panel;
 * `plugin-state` is main pushing back the registry snapshot that dialog renders;
 * and `settings-dialog` is main telling the preload to open the dialog (menu,
 * Ctrl+, or `LOUNGE_SETTINGS`). The dialog lives inside the music page, so only
 * the music window receives `plugin-state`/`settings-dialog` and sends
 * `settings-command`.
 *
 * The update group is the third: `update-state` is main pushing the availability
 * picture to the two places that show it (the in-page dialog's App section and
 * the in-page toast), `update-command` is the dialog persisting the toggle, and
 * `update-toast-command` is the toast asking main to install the download or open
 * its changelog.
 *
 * The app group carries the dialog's other App-section preference: `app-state`
 * is main pushing it and `app-command` is the dialog persisting the menu-bar
 * auto-hide toggle. It stays separate from `update-state`/`update-command`
 * because that pair is the update picture, not general app preferences.
 *
 * ## Trust: why the music page may send settings, update and app commands
 *
 * The settings dialog and update toast are rendered into the music page by the
 * preload, so their channels (`settings-command`, `update-command`,
 * `update-toast-command`, `app-command`) are trusted to the music origin, and
 * nowhere else.
 * The old split — settings commands from a local `file:` window, toast commands
 * from the music origin — is gone with the settings window, but the bound it
 * protected is still the point:
 *
 * - A compromised music page could toggle plugins, rewrite plugin config
 *   (including disabling the adblocker), flip the update-on-start toggle, flip
 *   the menu-bar auto-hide preference, open panels or trigger notifications.
 *   That is bounded nuisance, not escalation:
 *   every plugin is bundled first-party code, so no attacker-chosen code runs.
 * - It cannot exfiltrate data: these commands return nothing and expose no file,
 *   secret or arbitrary network capability; the push payloads are the settings
 *   shapes the dialog already renders.
 * - Main stays the only authority: strict wire schemas validate every envelope,
 *   each plugin's own schema validates every config write through `ctx.set`, and
 *   the `confirmedWarning` consent flag is enforced main-side before an injecting
 *   plugin can be enabled (the dialog only asks for the confirming click). A page
 *   that can call the channel directly could forge that flag, which is exactly
 *   why this trust is nuisance-level and not code execution.
 *
 * `plugin-command` deliberately stays a local-app-document channel: overlay
 * panels are `data:` windows, and the music page never needs to send panel
 * commands.
 */
export const loungeChannels = defineChannels([
  {
    channel: "video-event",
    direction: "renderer->main",
    payload: videoEventSchema,
  },
  {
    channel: "video-health",
    direction: "renderer->main",
    payload: videoHealthSchema,
  },
  {
    channel: "state-snapshot",
    direction: "main->renderer",
    payload: stateSnapshotSchema,
  },
  {
    channel: "playback-command",
    direction: "main->renderer",
    payload: playbackCommandSchema,
  },
  {
    channel: "transport-command",
    direction: "main->renderer",
    payload: transportCommandSchema,
  },
  {
    channel: "plugin-command",
    direction: "renderer->main",
    payload: pluginCommandSchema,
    response: pluginCommandResponseSchema,
  },
  {
    channel: "settings-command",
    direction: "renderer->main",
    payload: settingsCommandSchema,
  },
  {
    channel: "settings-dialog",
    direction: "main->renderer",
    payload: settingsDialogCommandSchema,
  },
  {
    channel: "plugin-state",
    direction: "main->renderer",
    payload: pluginStateSchema,
  },
  {
    channel: "update-state",
    direction: "main->renderer",
    payload: updateStateSchema,
  },
  {
    channel: "update-command",
    direction: "renderer->main",
    payload: updateCommandSchema,
  },
  {
    channel: "update-toast-command",
    direction: "renderer->main",
    payload: updateToastCommandSchema,
  },
  {
    channel: "app-state",
    direction: "main->renderer",
    payload: appStateSchema,
  },
  {
    channel: "app-command",
    direction: "renderer->main",
    payload: appCommandSchema,
  },
  {
    channel: "theme-state",
    direction: "main->renderer",
    payload: themeStateSchema,
  },
  {
    // The preload bridge's subscription bookkeeping: every `subscribe()` on a
    // pushed channel and its matching `unsubscribe()` report here, so main can
    // aim `state-snapshot` at the windows that actually listen. The records
    // only ever narrow delivery among windows the origin-trust rule already
    // accepts; which senders may report at all is the app's sender policy.
    channel: "subscription-command",
    direction: "renderer->main",
    payload: subscriptionCommandSchema,
  },
]);

export type LoungeChannels = typeof loungeChannels;

export type LoungeChannelName = keyof LoungeChannels;

/** Channel names the renderer may `invoke` on the Lounge registry. */
export type LoungeInvocableChannel = InvocableChannelKeys<LoungeChannels>;

/** Channel names the renderer may subscribe to on the Lounge registry. */
export type LoungeSubscribableChannel = SubscribableChannelKeys<LoungeChannels>;
