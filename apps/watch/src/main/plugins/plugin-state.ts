/**
 * Plugin-state snapshot: the registry as the settings dialog needs to see it.
 *
 * A pure function over the registration list plus the runtime's enabled set, so
 * the settings dialog never talks to the runtime itself — it renders what main
 * pushes and asks main to act.
 *
 * Settings descriptors are re-validated here against the wire schema rather than
 * trusted: a descriptor is plain data written by plugin code, and a field the
 * settings dialog cannot render must not reach it. Such a field is dropped with
 * a warning instead of failing the whole snapshot, so one bad descriptor cannot
 * take the window down. Plugin config schemas stay the only validators of
 * config *values*; this only validates the editor shape.
 *
 * The entry also carries each field's *currently stored* value, read from the
 * app's config store under the plugin id, plus the *schema default* the plugin
 * declares for it (computed main-side by running the plugin's own config schema
 * on an empty document). The settings dialog opens on stored ?? default, so a
 * field the user has never written still shows the value the plugin actually
 * runs with instead of an empty control. Stored values are passed through as
 * stored — already valid JSON, already validated by the plugin's schema.
 */
import { t } from "@lounge/i18n";
import type { PluginState, PluginStateEntry, SettingsField } from "@lounge/ipc";
import { settingsFieldSchema } from "@lounge/ipc";
import {
  describeSettings,
  readPluginConfigPath,
  readSettingsDefaults,
  splitPluginConfigPath,
} from "@lounge/plugin-kit";
import type { PluginDefinition } from "@lounge/plugin-kit";
import type { JsonValue } from "@lounge/store";

/**
 * The one config-store method this snapshot reads.
 *
 * Typed structurally so main hands over the real `ConfigStore` unchanged and a
 * test needs a one-line fake rather than a whole store.
 */
export interface PluginConfigReader {
  readonly getPluginConfig: (pluginId: string) => JsonValue | undefined;
}

/** What {@link buildPluginState} reads: registration order plus live enablement. */
export interface PluginStateInput {
  /** Registered definitions, in registration (display) order. */
  readonly definitions: readonly PluginDefinition[];
  /** Ids that are running right now (`runtime.enabled()`). */
  readonly enabled: readonly string[];
  /** The app's config store: where each plugin's stored config lives. */
  readonly configStore: PluginConfigReader;
  /**
   * Startup enable failures keyed by plugin id, when there are any. A plugin
   * named here is not running even though the persisted enable list still holds
   * its id, which is what the settings card's badge explains.
   */
  readonly startFailures?: ReadonlyMap<string, string>;
}

const wireFields = (definition: PluginDefinition): readonly SettingsField[] =>
  (describeSettings(definition)?.fields ?? []).flatMap((field) => {
    const parsed = settingsFieldSchema.safeParse(field);
    if (parsed.success) {
      return [parsed.data];
    }
    console.warn(
      `[lounge-watch] plugin "${definition.id}" declares a settings field the settings dialog cannot render`,
      field
    );
    return [];
  });

/**
 * The stored value of each field, keyed by field key.
 *
 * Values come straight from the stored config: the plugin's own schema was the
 * validator on the way in, so nothing here re-validates them. A field with
 * nothing stored is left out rather than sent as `undefined`, and a plugin with
 * no stored config gets no map at all, which is what tells the window to render
 * its controls empty.
 */
const storedValues = (
  configStore: PluginConfigReader,
  definition: PluginDefinition,
  fields: readonly SettingsField[]
): Record<string, JsonValue> | undefined => {
  const config = configStore.getPluginConfig(definition.id);
  const values: Record<string, JsonValue> = {};

  for (const field of fields) {
    let segments: readonly string[];
    try {
      segments = splitPluginConfigPath(field.key);
    } catch {
      // A key that is not a usable config path cannot be read; the field still
      // renders, it just starts empty.
      continue;
    }
    const value = readPluginConfigPath(config, segments);
    if (value !== undefined) {
      values[field.key] = value;
    }
  }

  return Object.keys(values).length === 0 ? undefined : values;
};

/** The schema defaults of the fields the wire schema accepted, keyed by field key. */
const defaultValues = (
  definition: PluginDefinition,
  fields: readonly SettingsField[]
): Record<string, JsonValue> | undefined => {
  const defaults = readSettingsDefaults(definition);
  const values: Record<string, JsonValue> = {};
  for (const field of fields) {
    if (Object.hasOwn(defaults, field.key)) {
      values[field.key] = defaults[field.key];
    }
  }
  return Object.keys(values).length === 0 ? undefined : values;
};

const toEntry = (
  input: PluginStateInput,
  definition: PluginDefinition
): PluginStateEntry => {
  const entry: PluginStateEntry = {
    enabled: input.enabled.includes(definition.id),
    id: definition.id,
    name: definition.name,
  };
  if (definition.description !== undefined) {
    entry.description = definition.description;
  }

  const failure = input.startFailures?.get(definition.id);
  if (failure !== undefined && failure !== "") {
    entry.failedToStart = failure;
  }

  // Presence of the opener is "owns a panel": the dialog offers "Open panel"
  // only when this is set and the plugin is enabled, and main re-checks both
  // before acting on the open-panel command.
  if (definition.openPanel !== undefined) {
    entry.hasPanel = true;
  }

  // The kit owns the wording and the "declared means injecting" rule; this only
  // carries the result across the wire.
  const warning = describeSettings(definition)?.warning;
  if (warning !== undefined) {
    // The kit owns the English wording; the watch app shows its localized
    // translation of the same warning.
    entry.warning = t("settings.domWarning");
  }

  const fields = wireFields(definition);
  if (fields.length > 0) {
    entry.settings = { fields: [...fields] };
    const values = storedValues(input.configStore, definition, fields);
    if (values !== undefined) {
      entry.values = values;
    }
    const defaults = defaultValues(definition, fields);
    if (defaults !== undefined) {
      entry.defaults = defaults;
    }
  }

  return entry;
};

/** Builds the whole snapshot; every registered plugin appears, enabled or not. */
export const buildPluginState = (input: PluginStateInput): PluginState => ({
  plugins: input.definitions.map((definition) => toEntry(input, definition)),
});
