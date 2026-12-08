/**
 * The app's read seam for a plugin's settings descriptor.
 *
 * The descriptor is plain data (`SettingsDescriptor` in `./types`), so the app
 * can serialize it to a settings UI in another process without shipping plugin
 * code. Reading it through this function rather than off the definition keeps
 * that boundary in one place: the shape can grow (or be normalized) here without
 * the app chasing every definition.
 */
import { INJECTION_WARNING, injectsIntoPage } from "./capabilities";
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
