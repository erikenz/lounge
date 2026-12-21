/**
 * The Ctrl+, (Cmd+, on macOS) settings shortcut's decision, as plain data.
 *
 * The decision lives here rather than inline in the `before-input-event`
 * handler so it is testable without Electron, and so the Wayland quirk it has
 * to absorb is documented next to the rule that absorbs it:
 *
 * Under the Wayland ozone backend, `before-input-event` receives only the
 * `keyUp` of a real keystroke — the `keyDown` is never delivered (verified
 * against Electron 45; the menu accelerator layer is similarly unreliable
 * there). A seam that matches `keyDown` only therefore never fires on a
 * Wayland desktop, which is exactly where the app's own window runs. So the
 * shortcut acts on both halves of the keystroke:
 *
 * - `keyDown` is the canonical path everywhere it is delivered: it can
 *   `preventDefault`, keeping the key away from the page.
 * - `keyUp` opens too. On X11 that is a second, harmless no-op after the
 *   `keyDown` open (an open over an open dialog just re-applies state); on
 *   Wayland it is the only path that exists. The keydown cannot be suppressed
 *   retroactively there — YouTube receives Ctrl+, and reacts to it however it
 *   does, which today is nothing.
 */
export interface SettingsShortcutInput {
  readonly control: boolean;
  readonly key: string;
  readonly meta: boolean;
  readonly type: string;
}

/** What the handler should do with one before-input event. */
export type SettingsShortcutAction = "ignore" | "open" | "open-prevented";

export const settingsShortcutAction = (
  input: SettingsShortcutInput,
  isMac: boolean
): SettingsShortcutAction => {
  if (input.key !== ",") {
    return "ignore";
  }
  // Cmd on macOS, Ctrl everywhere else — checked on both halves of the
  // keystroke, since either half may be the only one that arrives.
  const opened = isMac ? input.meta : input.control;
  if (!opened) {
    return "ignore";
  }
  if (input.type === "keyDown") {
    return "open-prevented";
  }
  if (input.type === "keyUp") {
    return "open";
  }
  return "ignore";
};
