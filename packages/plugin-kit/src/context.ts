/**
 * Plugin-scoped config access (`ctx.get` / `ctx.set`).
 *
 * Plugin config lives opaquely under `plugins[<id>]` in the app config document
 * and is validated by its owner. This module is the ONLY place a plugin is
 * supposed to read or write that slice: values are read through
 * `ConfigStore.getPluginConfig`, written through `ConfigStore.setPluginConfig`
 * (so the root schema re-validates the document), and validated against the
 * plugin's own schema before they are stored.
 */
import type { LoungeStore } from "@lounge/core";
import {
  readDottedPath,
  splitDottedPath,
  toJsonValue,
  writeDottedPath,
} from "@lounge/store";
import type { ConfigStore, JsonValue } from "@lounge/store";

import { PluginKitError } from "./errors";
import type { OverlayService } from "./overlay";
import type {
  ComponentConfig,
  DialogsSeam,
  KeyRegistrationSeam,
  NotifySeam,
  PageBridgeSeam,
  PageInjectSeam,
  PlaybackSeam,
  PluginContext,
  PluginDefinition,
  RequestBlockSeam,
  SessionCookiesSeam,
  TransportSeam,
  WebExtensionSeam,
} from "./types";

const isPlainConfig = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Split a plugin-scoped dotted path, rejecting empty and pollution segments. */
export const splitPluginConfigPath = (path: string): readonly string[] => {
  const split = splitDottedPath(path);
  if (!split.ok) {
    throw new PluginKitError(
      "invalid-path",
      split.problem === "empty"
        ? "Plugin config path must be a non-empty string"
        : `Invalid plugin config path: "${path}"`
    );
  }
  return split.segments;
};

/** Read a nested value; returns `undefined` for a missing branch. */
export const readPluginConfigPath = (
  root: unknown,
  segments: readonly string[]
): JsonValue | undefined => readDottedPath(root, segments);

/** Immutably set a nested value, creating intermediate objects. */
export const writePluginConfigPath = (
  root: Record<string, JsonValue>,
  segments: readonly string[],
  value: JsonValue
): Record<string, JsonValue> => {
  if (segments.length === 0) {
    throw new PluginKitError(
      "invalid-path",
      "Plugin config path must not be empty"
    );
  }
  return writeDottedPath(root, segments, value) as Record<string, JsonValue>;
};

/**
 * Reject values that cannot survive a JSON round-trip.
 *
 * The config file is JSON; storing a function, `undefined` or a class instance
 * would silently disappear on the next save, so it fails at the call site.
 */
export const toPluginConfigValue = (value: unknown): JsonValue => {
  const json = toJsonValue(value);
  if (json === undefined) {
    throw new PluginKitError(
      "invalid-value",
      "Plugin config value is not JSON-serializable"
    );
  }
  return json;
};

/**
 * Validate a candidate config against the plugin's own schema.
 *
 * The schema is supplied structurally (`safeParse`) so a plugin can hand over a
 * zod object without this package depending on zod. It is mandatory: with
 * nothing to validate against, a write would reach the config document
 * unchecked, so a definition that omits `config` entirely is rejected here
 * (the type already makes `config.schema` impossible to forget).
 */
export const parsePluginConfig = (
  pluginId: string,
  config: ComponentConfig | undefined,
  candidate: JsonValue
): JsonValue => {
  const schema = config?.schema;
  if (schema === undefined) {
    throw new PluginKitError(
      "invalid-config",
      `Plugin "${pluginId}" declares no config schema`
    );
  }
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    throw new PluginKitError(
      "invalid-config",
      `Invalid config for plugin "${pluginId}"`
    );
  }
  return parsed.data === undefined
    ? candidate
    : toPluginConfigValue(parsed.data);
};

/**
 * The config a plugin's schema produces from an empty document.
 *
 * Runs the plugin's own schema with `{}` and returns its output: on a zod
 * object every defaulted key is filled in, which is the same default document
 * the plugin reads before a user has written anything. A plugin with no schema,
 * or one whose schema rejects an empty document (a required key without a
 * default), has no computed defaults and yields `undefined` rather than a made-up
 * document.
 */
export const readPluginConfigDefaults = (
  definition: PluginDefinition
): JsonValue | undefined => {
  const schema = definition.config?.schema;
  if (schema === undefined) {
    return undefined;
  }
  const parsed = schema.safeParse({});
  if (!parsed.success || parsed.data === undefined) {
    return undefined;
  }
  return parsed.data;
};

/** What the host app injects to build plugin contexts. */
export interface PluginContextDeps {
  readonly stateStore: LoungeStore;
  readonly configStore: ConfigStore;
  readonly overlays: OverlayService;
  /**
   * App-provided transport seam, forwarded to every context unchanged.
   *
   * Optional, and the kit never implements it: sending a transport action means
   * a main bridge and a window's `webContents`, neither of which this package is
   * allowed to know about. A host without one builds contexts without it.
   */
  readonly transport?: TransportSeam;
  /**
   * App-provided request-blocking seam, forwarded to every context unchanged.
   *
   * Optional for the same reason: the filter is `session.webRequest`, which is
   * Electron's, not the kit's.
   */
  readonly requests?: RequestBlockSeam;
  /**
   * App-provided keyboard-shortcut seam, forwarded to every context unchanged.
   *
   * Optional, and the kit never implements it: a global accelerator registry is
   * the app's (Electron's `globalShortcut`), not the kit's.
   */
  readonly keys?: KeyRegistrationSeam;
  /**
   * App-provided playback-control seam, forwarded to every context unchanged.
   *
   * Optional for the same reason: applying a rate or asking for picture-in-picture
   * means a `webContents` and a `<video>` element, neither of which belongs here.
   */
  readonly playback?: PlaybackSeam;
  /**
   * App-provided page-world script seam, forwarded to every context unchanged.
   *
   * Optional for the same reason: running a script in the page means a
   * `webContents` and a main-world execution context, neither of which this
   * package is allowed to know about.
   */
  readonly inject?: PageInjectSeam;
  /**
   * App-provided desktop-notification seam, forwarded to every context
   * unchanged.
   *
   * Optional for the same reason: showing a toast means Electron's main-process
   * `Notification`, which this package is not allowed to know about.
   */
  readonly notify?: NotifySeam;
  /**
   * App-provided page-request/event seam, forwarded to every context unchanged.
   */
  readonly pageBridge?: PageBridgeSeam;
  /**
   * App-provided session-cookie seam, forwarded to every context unchanged.
   */
  readonly cookies?: SessionCookiesSeam;
  readonly extensions?: WebExtensionSeam;
  readonly dialogs?: DialogsSeam;
  readonly disableSelf?: () => void;
}

/**
 * Build a context for one plugin; the app may override it, tests usually do.
 *
 * Ownership rules (see README "Plugin contract"):
 * - Every plugin config read/write goes through `ctx.get` / `ctx.set`. Reaching
 *   into `configStore` directly from a plugin is a contract violation.
 * - Components render ONLY into overlay windows opened by `ctx.overlay`. They
 *   never touch the YouTube page's DOM; `ctx.stateStore` is the only view of
 *   playback state.
 * - Components/handlers must be disposed on disable: return a cleanup function
 *   from `component`, and let the kit close your overlays.
 */
export type PluginContextFactory = (
  definition: PluginDefinition,
  deps: PluginContextDeps
) => PluginContext;

export const createPluginContext: PluginContextFactory = (definition, deps) => {
  const {
    configStore,
    cookies,
    dialogs,
    disableSelf,
    extensions,
    inject,
    keys,
    notify,
    overlays,
    pageBridge,
    playback,
    requests,
    stateStore,
    transport,
  } = deps;
  const pluginId = definition.id;

  // No type parameter: `ctx.get` cannot know a path's value type, and letting
  // callers name one would turn every read into an unchecked assertion. The
  // stored value is `unknown` until the caller narrows it.
  const get = (path: string): JsonValue | undefined => {
    const segments = splitPluginConfigPath(path);
    const stored = configStore.getPluginConfig(pluginId);
    return readPluginConfigPath(stored, segments);
  };

  const set = (path: string, value: unknown): void => {
    // A definition with no config block has no schema, so this throws before
    // anything reaches the store — the slice stays untouched.
    const segments = splitPluginConfigPath(path);
    const stored = configStore.getPluginConfig(pluginId);
    const current = isPlainConfig(stored) ? stored : {};
    const candidate = writePluginConfigPath(
      current,
      segments,
      toPluginConfigValue(value)
    );
    configStore.setPluginConfig(
      pluginId,
      parsePluginConfig(pluginId, definition.config, candidate)
    );
  };

  /**
   * The store notifies for every mutation in the whole document; this scope
   * keeps only the ones that touched this plugin's own namespace, decided by
   * comparing the slice's JSON copy against the last one seen. The copy is
   * small (it is one plugin's settings) and the notification arrives only on
   * writes, so the compare never runs at playback rate.
   */
  const onConfigChange = (listener: () => void): (() => void) => {
    let lastSeen = JSON.stringify(
      configStore.getPluginConfig(pluginId) ?? null
    );
    return configStore.subscribe(() => {
      const current = JSON.stringify(
        configStore.getPluginConfig(pluginId) ?? null
      );
      if (current === lastSeen) {
        return;
      }
      lastSeen = current;
      listener();
    });
  };

  /**
   * A missing seam stays a MISSING property rather than a present `undefined`, so
   * a plugin cannot tell "no transport" from "a transport that is broken".
   */
  const seams: {
    cookies?: SessionCookiesSeam;
    dialogs?: DialogsSeam;
    disableSelf?: () => void;
    extensions?: WebExtensionSeam;
    inject?: PageInjectSeam;
    keys?: KeyRegistrationSeam;
    notify?: NotifySeam;
    pageBridge?: PageBridgeSeam;
    playback?: PlaybackSeam;
    requests?: RequestBlockSeam;
    transport?: TransportSeam;
  } = {};
  if (cookies !== undefined) {
    seams.cookies = cookies;
  }
  if (dialogs !== undefined) {
    seams.dialogs = dialogs;
  }
  if (disableSelf !== undefined) {
    seams.disableSelf = disableSelf;
  }
  if (extensions !== undefined) {
    seams.extensions = extensions;
  }
  if (inject !== undefined) {
    seams.inject = inject;
  }
  if (keys !== undefined) {
    seams.keys = keys;
  }
  if (notify !== undefined) {
    seams.notify = notify;
  }
  if (pageBridge !== undefined) {
    seams.pageBridge = pageBridge;
  }
  if (playback !== undefined) {
    seams.playback = playback;
  }
  if (requests !== undefined) {
    seams.requests = requests;
  }
  if (transport !== undefined) {
    seams.transport = transport;
  }

  return {
    configStore,
    get,
    onConfigChange,
    overlay: (name, options) => overlays.create(pluginId, name, options),
    set,
    stateStore,
    ...seams,
  };
};
