/**
 * The one extra step enabling a page-injecting plugin costs.
 *
 * Stateless on purpose: the warning arrives with the snapshot, `plugin-state` is
 * the only source of truth, and nothing is remembered across enables — a
 * confirmation that persisted would turn a labelled risk into a one-off click.
 *
 * The step is a second click on the same toggle (the button becomes "Confirm
 * enable"), not a modal: the window has no blocking dialog, and the warning the
 * user is confirming stays on screen next to the button. Pure by construction,
 * so the policy the window runs is testable without a DOM.
 *
 * This is the UI half of the consent: main refuses an `enable` for a
 * DOM-injecting plugin that does not carry `confirmedWarning`, so a window that
 * skipped the second click gets a refusal instead of a running plugin.
 */

import type { PluginStateEntry } from "@lounge/ipc";

/** What a click on a plugin's toggle would do. */
export type ToggleOutcome = "enable" | "disable" | "arm";

/**
 * Resolves one click: `arm` means "this click only arms the second one".
 *
 * Disabling is never gated, and a plain plugin enables on the first click, which
 * is what keeps today's window unchanged. `armed` is the renderer's own memory
 * that the user just clicked a capability plugin once — it is dropped when the
 * command goes out, so the next enable of that plugin asks again.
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
