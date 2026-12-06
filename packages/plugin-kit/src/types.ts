/**
 * The plugin contract (§3.6 of the spec).
 *
 * A plugin is a source-only ESM TypeScript package under `plugins/<id>` whose
 * default export is a `PluginDefinition`.
 *
 * Ownership rules, in one place:
 * - **Config**: `ctx.get` / `ctx.set` are the only legal way to read or write a
 *   plugin's config. Touching `configStore` directly from plugin code is a
 *   violation; the kit owns validation and persistence.
 * - **DOM**: a plugin renders only into the overlay window it owns through
 *   `ctx.overlay`. Plugins never read or mutate YouTube's DOM; playback state
 *   arrives through `ctx.stateStore`, which the integration layer fills from
 *   network traffic and `<video>` events.
 * - **Cleanup**: whatever a plugin attaches (timers, listeners, subscriptions)
 *   must be released when it is disabled. Return a disposer from `component`
 *   and let the kit close your overlays.
 */
import type { LoungeStore } from "@lounge/core";
import type { ConfigStore, JsonValue } from "@lounge/store";

import type { OverlayHandle, OverlayOptions } from "./overlay";

/**
 * Minimal structural schema shape: `{ success: true, data }` on success.
 *
 * Deliberately not zod: a plugin supplies its own `z.ZodType` and this package
 * stays dependency-free.
 */
export interface ConfigSchemaLike {
  safeParse: (value: unknown) => { success: boolean; data?: JsonValue };
}

/** Editor-tab basic config schema for a plugin. */
export interface ComponentConfig {
  readonly schema?: ConfigSchemaLike;
}

/**
 * One editable setting, rendered by the app's settings UI.
 *
 * `key` is the plugin-scoped config path a write goes to, i.e. exactly what the
 * plugin passes to `ctx.set(key, value)`. The descriptor is data only: plain
 * JSON, no runtime validator. The plugin's `config.schema` stays the only
 * validator; the descriptor tells a UI what to put on screen.
 */
export type SettingsField =
  | {
      key: string;
      label: string;
      type: "number";
      min?: number;
      max?: number;
      step?: number;
    }
  | { key: string; label: string; type: "boolean" }
  | { key: string; label: string; type: "string" }
  | {
      key: string;
      label: string;
      type: "select";
      options: readonly { value: string; label: string }[];
    };

/**
 * What a settings UI needs to render a plugin's editor: ordered fields.
 *
 * Serializable by construction (see {@link SettingsField}), so the app can hand
 * it across the process boundary without shipping code.
 */
export interface SettingsDescriptor {
  readonly fields: readonly SettingsField[];
}

export type PluginDisposer = () => void;

/**
 * Main-process component logic.
 *
 * Runs once on enable. Returning a disposer is an extension to the §3.6
 * signature (`void` only there) so components have a cleanup channel; returning
 * nothing stays valid.
 */
// oxlint-disable typescript/no-invalid-void-type -- the `void` constituent is the contract: a component may return nothing, and an optional disposer is the one extension.
export type PluginComponent = (
  ctx: PluginContext
) => PluginDisposer | undefined | void;
// oxlint-enable typescript/no-invalid-void-type

/** Owns one OS overlay window; resolved once the plugin is fully enabled. */
export type PluginOverlaySetup = (ctx: PluginContext) => Promise<void>;

export interface PluginDefinition {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly component?: PluginComponent;
  readonly overlay?: PluginOverlaySetup;
  readonly config?: ComponentConfig;
  /**
   * Editable settings for the app's settings UI (extension, data only).
   *
   * Optional: a plugin whose state lives in its own panel (channel-defaults) has
   * no scalar settings and omits it. Keys must be paths its `ctx.set` accepts.
   */
  readonly settings?: SettingsDescriptor;
  /**
   * Extension beyond §3.6: plugin ids that must be enabled first.
   *
   * Dependencies must be registered before the dependent (the registry fails
   * loudly otherwise) and are enabled automatically by the runtime.
   */
  readonly dependencies?: readonly string[];
}

/** What every plugin receives. */
export interface PluginContext {
  /** Read a plugin-scoped config value (`"theme"`, `"editor.fontSize"`). */
  get: <T = unknown>(path: string) => T | undefined;
  /** Write a plugin-scoped config value; validated by the plugin's schema. */
  set: (path: string, value: unknown) => void;
  /** Open an OS overlay window owned by this plugin. */
  overlay: (name: string, options: OverlayOptions) => OverlayHandle;
  readonly stateStore: LoungeStore;
  readonly configStore: ConfigStore;
}
