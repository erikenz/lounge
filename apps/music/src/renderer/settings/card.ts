/**
 * Pure helpers for what a plugin card shows.
 *
 * Kept out of `settings.ts` so the value fallback and badge text are testable
 * without a DOM: the settings page itself reads them while building controls.
 */
import type { PluginStateEntry } from "@lounge/ipc";
import type { JsonValue } from "@lounge/store";

/**
 * The value a field control starts on.
 *
 * The stored value wins when the user has one (including `false`, `0` and an
 * empty string); otherwise the plugin's schema default computed by main fills
 * the control, so `sleep-timer`'s default length is visible before any write.
 */
export const effectiveFieldValue = (
  entry: Pick<PluginStateEntry, "defaults" | "values">,
  key: string
): JsonValue | undefined => entry.values?.[key] ?? entry.defaults?.[key];

/** The failed-start badge text, or `undefined` when the plugin started. */
export const failedToStartLabel = (
  failedToStart: string | undefined
): string | undefined =>
  failedToStart === undefined ? undefined : `Failed to start: ${failedToStart}`;
