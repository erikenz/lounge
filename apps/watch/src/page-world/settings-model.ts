/**
 * Pure helpers for the in-page settings dialog.
 *
 * Kept out of `settings-dialog.ts` so the effective-value fallback, badge text
 * and the two-click enabling policy are testable without a DOM: the dialog
 * itself reads them while building controls.
 */
import { t } from "@lounge/i18n";
import type { PluginStateEntry } from "@lounge/ipc";
import type { JsonValue } from "@lounge/store";

/** What a click on a plugin's toggle would do. */
export type ToggleOutcome = "arm" | "disable" | "enable";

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
  failedToStart === undefined
    ? undefined
    : t("settings.failedToStart", { reason: failedToStart });

/**
 * Resolves one toggle click: `arm` means "this click only arms the second one".
 *
 * The warning arrives with the snapshot and is the only source of truth; the
 * armed mark lives only in the renderer and is dropped when the command goes
 * out, so every enable of an injecting plugin costs the same two clicks.
 * Disabling is never gated, and a plain plugin enables on the first click.
 */
export const toggleOutcome = (
  entry: Pick<PluginStateEntry, "enabled" | "warning">,
  armed: boolean
): ToggleOutcome => {
  if (entry.enabled) {
    return "disable";
  }
  return entry.warning === undefined || armed ? "enable" : "arm";
};

/** The visible label of a plugin's toggle button. */
export const toggleButtonLabel = (
  entry: Pick<PluginStateEntry, "enabled">,
  armed: boolean
): string => {
  if (entry.enabled) {
    return t("settings.enabled");
  }
  return armed ? t("settings.confirmEnable") : t("settings.disabled");
};

/** The toggle button's class for its current state. */
export const toggleClassName = (
  entry: Pick<PluginStateEntry, "enabled" | "warning">,
  armed: boolean
): string => {
  if (entry.enabled) {
    return "toggle on";
  }
  return entry.warning !== undefined && armed ? "toggle armed" : "toggle";
};

/** The toggle button's tooltip, explaining the second click when armed. */
export const toggleButtonTitle = (
  entry: Pick<PluginStateEntry, "enabled">,
  armed: boolean
): string => {
  if (entry.enabled) {
    return t("settings.disablePlugin");
  }
  return armed ? t("settings.confirmTitle") : t("settings.enablePlugin");
};

/**
 * A number as the field's step is written: "0.001" keeps three decimals.
 *
 * `String(value)` is already the shortest round trip for an ordinary step, so a
 * step written without fractional digits (or in exponent form) has no grid to
 * round to and is left alone; the rest are rounded to the step's own precision,
 * which trims the `0.30000000000000004` a step grid produces down to "0.3".
 */
export const formatNumber = (
  value: number,
  step: number | undefined
): string => {
  const [, fraction = ""] = String(step).split(".");
  if (step === undefined || fraction === "") {
    return String(value);
  }
  return value.toFixed(fraction.length).replace(/\.?0+$/u, "");
};
