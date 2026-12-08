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
import type { ConfigStore, JsonValue } from "@lounge/store";

import { PluginKitError } from "./errors";
import type { OverlayService } from "./overlay";
import type {
  ComponentConfig,
  KeyRegistrationSeam,
  NotifySeam,
  PageInjectSeam,
  PlaybackSeam,
  PluginContext,
  PluginDefinition,
  RequestBlockSeam,
  TransportSeam,
} from "./types";

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

const isPlainConfig = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Split a plugin-scoped dotted path, rejecting empty and pollution segments. */
export const splitPluginConfigPath = (path: string): readonly string[] => {
  if (typeof path !== "string" || path.trim() === "") {
    throw new PluginKitError(
      "invalid-path",
      "Plugin config path must be a non-empty string"
    );
  }
  const segments = path.split(".");
  for (const segment of segments) {
    if (segment === "" || FORBIDDEN_SEGMENTS.has(segment)) {
      throw new PluginKitError(
        "invalid-path",
        `Invalid plugin config path: "${path}"`
      );
    }
  }
  return segments;
};

/** Read a nested value; returns `undefined` for a missing branch. */
export const readPluginConfigPath = (
  root: unknown,
  segments: readonly string[]
): JsonValue | undefined => {
  let cursor: unknown = root;
  for (const segment of segments) {
    if (!isPlainConfig(cursor) || !Object.hasOwn(cursor, segment)) {
      return undefined;
    }
    cursor = cursor[segment];
  }
  return cursor as JsonValue | undefined;
};

/** Immutably set a nested value, creating intermediate objects. */
export const writePluginConfigPath = (
  root: Record<string, JsonValue>,
  segments: readonly string[],
  value: JsonValue
): Record<string, JsonValue> => {
  const [head, ...rest] = segments;
  if (head === undefined) {
    throw new PluginKitError(
      "invalid-path",
      "Plugin config path must not be empty"
    );
  }
  if (rest.length === 0) {
    return { ...root, [head]: value };
  }
  const branch = root[head];
  return {
    ...root,
    [head]: writePluginConfigPath(
      isPlainConfig(branch) ? branch : {},
      rest,
      value
    ),
  };
};

/**
 * Reject values that cannot survive a JSON round-trip.
 *
 * The config file is JSON; storing a function, `undefined` or a class instance
 * would silently disappear on the next save, so it fails at the call site.
 */
export const toPluginConfigValue = (value: unknown): JsonValue => {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    text = undefined;
  }
  if (text === undefined) {
    throw new PluginKitError(
      "invalid-value",
      "Plugin config value is not JSON-serializable"
    );
  }
  return JSON.parse(text) as JsonValue;
};

/**
 * Validate a candidate config against the plugin's own schema.
 *
 * The schema is supplied structurally (`safeParse`) so a plugin can hand over a
 * zod object without this package depending on zod.
 */
export const parsePluginConfig = (
  pluginId: string,
  config: ComponentConfig | undefined,
  candidate: JsonValue
): JsonValue => {
  const schema = config?.schema;
  if (schema === undefined) {
    return candidate;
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
    inject,
    keys,
    notify,
    overlays,
    playback,
    requests,
    stateStore,
    transport,
  } = deps;
  const pluginId = definition.id;

  const get = <T = JsonValue>(path: string): T | undefined => {
    const segments = splitPluginConfigPath(path);
    const stored = configStore.getPluginConfig(pluginId);
    return readPluginConfigPath(stored, segments) as T | undefined;
  };

  const set = (path: string, value: unknown): void => {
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
   * A missing seam stays a MISSING property rather than a present `undefined`, so
   * a plugin cannot tell "no transport" from "a transport that is broken".
   */
  const seams: {
    inject?: PageInjectSeam;
    keys?: KeyRegistrationSeam;
    notify?: NotifySeam;
    playback?: PlaybackSeam;
    requests?: RequestBlockSeam;
    transport?: TransportSeam;
  } = {};
  if (inject !== undefined) {
    seams.inject = inject;
  }
  if (keys !== undefined) {
    seams.keys = keys;
  }
  if (notify !== undefined) {
    seams.notify = notify;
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
    overlay: (name, options) => overlays.create(pluginId, name, options),
    set,
    stateStore,
    ...seams,
  };
};
