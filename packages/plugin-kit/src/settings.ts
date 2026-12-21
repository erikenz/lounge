/**
 * The app's read seam for a plugin's settings descriptor.
 *
 * The descriptor is plain data (`SettingsDescriptor` in `./types`), so the app
 * can serialize it to a settings UI in another process without shipping plugin
 * code. Reading it through this function rather than off the definition keeps
 * that boundary in one place: the shape can grow (or be normalized) here without
 * the app chasing every definition.
 */
import type { JsonValue } from "@lounge/store";

import { INJECTION_WARNING, injectsIntoPage } from "./capabilities";
import {
  readPluginConfigDefaults,
  readPluginConfigPath,
  splitPluginConfigPath,
} from "./context";
import type { PluginDefinition, SettingsDescription } from "./types";

/**
 * The plugin's descriptor, or `undefined` when it has no editable settings.
 *
 * No validation: definitions are module-level constants, and the plugin's own
 * `config.schema` is the only validator in the system.
 *
 * A plugin that declares DOM injection gets the capability and the standard
 * warning appended — the one place the app reads them from, so the settings
 * window never re-derives what "injects" means. A plain plugin's descriptor is
 * returned as-is (not copied), so nothing about today's plugins changes.
 */
export const describeSettings = (
  definition: PluginDefinition
): SettingsDescription | undefined => {
  if (!injectsIntoPage(definition)) {
    return definition.settings;
  }

  return {
    fields: definition.settings?.fields ?? [],
    injectsIntoPage: true,
    warning: INJECTION_WARNING,
  };
};

/**
 * The schema default of every editable settings field, keyed by its config path.
 *
 * The defaults come from running the plugin's own config schema on an empty
 * document ({@link readPluginConfigDefaults}); dotted field keys are read out of
 * that document with the same path splitter `ctx.get` uses. Fields the schema
 * gives no default to (or a malformed key) are left out instead of invented, so
 * a caller can treat "present" as "this field has a default".
 */
export const readSettingsDefaults = (
  definition: PluginDefinition
): Record<string, JsonValue> => {
  const defaults = readPluginConfigDefaults(definition);
  const values: Record<string, JsonValue> = {};
  if (defaults === undefined) {
    return values;
  }

  for (const field of describeSettings(definition)?.fields ?? []) {
    let segments: readonly string[];
    try {
      segments = splitPluginConfigPath(field.key);
    } catch {
      // A key that is not a usable config path has no readable default; the
      // field itself still renders.
      continue;
    }
    const value = readPluginConfigPath(defaults, segments);
    if (value !== undefined) {
      values[field.key] = value;
    }
  }

  return values;
};
