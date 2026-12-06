/**
 * The app's read seam for a plugin's settings descriptor.
 *
 * The descriptor is plain data (`SettingsDescriptor` in `./types`), so the app
 * can serialize it to a settings UI in another process without shipping plugin
 * code. Reading it through this function rather than off the definition keeps
 * that boundary in one place: the shape can grow (or be normalized) here without
 * the app chasing every definition.
 */
import type { PluginDefinition, SettingsDescriptor } from "./types";

/**
 * The plugin's descriptor, or `undefined` when it has no editable settings.
 *
 * No validation and no copying: definitions are module-level constants, and the
 * plugin's own `config.schema` is the only validator in the system.
 */
export const describeSettings = (
  definition: PluginDefinition
): SettingsDescriptor | undefined => definition.settings;
