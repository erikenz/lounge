/**
 * The in-page settings dialog, as a DOM component inside the music page.
 *
 * `main` pushes `settings-dialog` to open it; the dialog subscribes to
 * `plugin-state`, `update-state` and `app-state` and renders two sections: App
 * (the updates toggle and menu-bar preference) and Plugins (one card per
 * registered plugin). Nothing about it is a
 * window: it is a modeless panel positioned with `position: fixed`, so it lands
 * centered on every compositor — including native Wayland, where a client
 * cannot place a window. The player stays usable while it is open; it closes
 * only on its own close button or Esc, never on click-away.
 *
 * ## Why injection is acceptable here
 *
 * Like the update toast (`update-toast.ts`), this is one of the app's two narrow
 * page-UI exceptions. The component never reads the page or touches YouTube
 * markup; it appends one host element to `document.body` and draws inside an
 * open shadow root, so page CSS cannot style it and app CSS cannot leak out.
 * The root is `open` for the same reason as the toast's: CSS is the isolation
 * that matters, and an open root keeps the app's UI inspectable by devtools, an
 * accessibility snapshot and a test. Nothing secret lives inside it.
 *
 * ## Re-rendering never interrupts typing
 *
 * A plugin-state push rebuilds the card list only when the snapshot signature
 * changes, and controls are cached by focus id and reused across rebuilds; the
 * control the user is typing in is skipped by `prefill` and regains focus after
 * the rebuild. The App section is updated in place. A push caused by another
 * card's toggle can therefore never stomp the control being edited.
 *
 * ## Failure is not fatal
 *
 * Every DOM operation happens inside the caller's guard, and this module never
 * throws on a state it did not expect (`body` missing, a subscription refused):
 * settings UI must never be the reason the music page breaks.
 */
import type {
  AppCommand,
  AppState,
  PluginState,
  PluginStateEntry,
  SettingsCommand,
  SettingsDialogCommand,
  SettingsField,
  UpdateCommand,
  UpdateState,
} from "@lounge/ipc";
import {
  canCheckNow,
  checkButtonLabel,
  installActionLabel,
  showInstallAction,
  updateStatusView,
} from "@lounge/shell/update-model";
import type { JsonValue } from "@lounge/store";
import {
  createMultiSearchSelect,
  createSearchSelect,
  LOUNGE_UI_STYLES,
} from "@lounge/ui";
import type {
  LoungeMultiSearchSelectHandle,
  LoungeSearchSelectHandle,
  UiComboboxElement,
} from "@lounge/ui";

import {
  effectiveFieldValue,
  failedToStartLabel,
  formatNumber,
  toggleButtonLabel,
  toggleButtonTitle,
  toggleClassName,
  toggleOutcome,
} from "./settings-model";

/** Host element id, prefixed so it cannot collide with anything the page ships. */
const HOST_ID = "lounge-settings-dialog";

/** Above anything the page layers over its player. */
const Z_INDEX = 2_147_483_647;

/** How long a text/number edit waits before it is sent. */
const DEBOUNCE_MS = 250;

/**
 * The search prompts the two combobox shapes open with.
 *
 * A single-choice search shows what typing does; a multi-choice one shows that
 * each match is one more chip. The lists behind them are long (the languages
 * plugin offers 150+ choices), which is why they are searchable at all.
 */
const SEARCH_SELECT_PLACEHOLDER = "Type to search…";
const SEARCH_MULTI_PLACEHOLDER = "Type to add…";

/**
 * Panel styles, applied inside the shadow root.
 *
 * `all: initial` on the host stops inherited page properties from arriving: a
 * shadow boundary blocks page *rules* but not inheritance. There is deliberately
 * no full-viewport backdrop: a modeless panel must leave the player clickable
 * outside its 420px box.
 */
const STYLES = `
  :host {
    all: initial;
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: ${Z_INDEX};
    display: block;
    width: 560px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 64px);
    color: #e7e7ea;
    font: 12px/1.5 ui-sans-serif, system-ui, sans-serif;
    text-align: left;
    /* No layout containment: it would make this host the containing block
     * for the design system's fixed-position popup, which renders in the top
     * layer and must size itself against the viewport. */
  }

  * {
    box-sizing: border-box;
  }

  .panel {
    position: relative;
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - 64px);
    background: #17171d;
    border: 1px solid #26262e;
    border-radius: 12px;
    box-shadow: 0 16px 40px rgb(0 0 0 / 55%);
    overflow: hidden;
  }

  .header {
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid #26262e;
    padding: 10px 14px;
  }

  .header h1 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .scroll {
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
    min-height: 0;
    padding: 12px 14px 14px;
  }

  h2 {
    margin: 2px 0 0;
    color: #8b8b95;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .status {
    margin: 0;
    color: #8b8b95;
    min-height: 1.5em;
  }

  .status.error {
    color: #e0a26a;
  }

  .plugins {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .plugin {
    background: #101014;
    border: 1px solid #26262e;
    border-radius: 8px;
    padding: 10px 12px;
  }

  .plugin.off {
    opacity: 0.72;
  }

  .head {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .name {
    font-weight: 600;
    font-size: 13px;
  }

  .description {
    margin: 2px 0 0;
    color: #8b8b95;
  }

  .toggle {
    margin-left: auto;
    flex: 0 0 auto;
  }

  .inject-warning {
    position: relative;
    flex: 0 0 auto;
    align-self: center;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border: 1px solid #e0a26a;
    border-radius: 50%;
    color: #e0a26a;
    font-size: 11px;
    font-weight: 700;
    line-height: 1;
    cursor: help;
  }

  .inject-warning::after {
    content: attr(data-tip);
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 10;
    width: max-content;
    max-width: 300px;
    padding: 6px 8px;
    border: 1px solid #e0a26a;
    border-radius: 6px;
    background: #17171d;
    color: #e7e7ea;
    font-size: 11px;
    font-weight: 400;
    line-height: 1.4;
    white-space: normal;
    text-align: left;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
  }

  .inject-warning:hover::after,
  .inject-warning:focus-visible::after {
    opacity: 1;
    visibility: visible;
  }

  .failed {
    border-left: 2px solid #e06a6a;
    margin: 8px 0 0;
    padding-left: 8px;
    color: #e06a6a;
  }

  .fields {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
  }

  .field {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .field label {
    flex: 1 1 auto;
    color: #8b8b95;
  }

  .field > select {
    appearance: none;
    -webkit-appearance: none;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238b8b95' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 9px center;
    background-size: 14px 14px;
    padding-right: 28px;
  }

  .field > select option {
    background: #0d0d11;
    color: #e7e7ea;
  }

  .field > input[type="number"],
  .field > input[type="text"],
  .field > select {
    flex: 0 0 200px;
    min-width: 0;
    box-sizing: border-box;
    height: 30px;
    background: #0d0d11;
    border: 1px solid #2a2a33;
    border-radius: 10px;
    color: #e7e7ea;
    font: inherit;
    padding: 4px 9px;
    transition: border-color 120ms ease, box-shadow 120ms ease;
  }

  .field > input[type="number"]:focus,
  .field > input[type="text"]:focus,
  .field > select:focus {
    border-color: #7ad3c3;
    box-shadow: 0 0 0 3px rgb(122 211 195 / 18%);
    outline: none;
  }

  .field > input[type="checkbox"] {
    accent-color: #7ad3c3;
    margin-left: auto;
  }

  .empty {
    margin: 8px 0 0;
    color: #8b8b95;
  }

  .update-version {
    margin: 6px 0 0;
    color: #8b8b95;
  }

  .update-status {
    margin: 6px 0 0;
    color: #8b8b95;
    min-height: 1.5em;
  }

  .update-status.ready {
    color: #7ad3c3;
  }

  .update-status.error {
    color: #e06a6a;
  }

  .link {
    background: none;
    border: 0;
    color: #7ad3c3;
    cursor: pointer;
    font: inherit;
    padding: 0;
    text-decoration: underline;
  }

  .link:hover,
  .link:focus-visible {
    color: #e7e7ea;
  }

  button.primary {
    border-color: #7ad3c3;
    color: #7ad3c3;
  }

  button:disabled {
    cursor: default;
    opacity: 0.55;
  }

  .actions {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }

  button {
    background: #22222b;
    border: 1px solid #2a2a33;
    border-radius: 8px;
    color: #e7e7ea;
    cursor: pointer;
    font: inherit;
    min-height: 28px;
    padding: 4px 11px;
    transition: background 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
  }

  button:hover {
    background: #2a2a35;
    border-color: #3a3a45;
  }

  button:focus-visible {
    border-color: #7ad3c3;
    box-shadow: 0 0 0 3px rgb(122 211 195 / 18%);
    outline: none;
  }

  button.on {
    border-color: #7ad3c3;
    color: #7ad3c3;
  }

  button.danger {
    border-color: #e06a6a;
    color: #e06a6a;
  }

  button.danger:hover,
  button.danger:focus-visible {
    border-color: #ff8a8a;
    color: #ff8a8a;
  }

  .confirm-backdrop {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgb(0 0 0 / 55%);
  }

  .confirm-backdrop[hidden] {
    display: none;
  }

  .confirm {
    width: 300px;
    max-width: 100%;
    padding: 14px;
    border: 1px solid #26262e;
    border-radius: 10px;
    background: #17171d;
    box-shadow: 0 16px 40px rgb(0 0 0 / 55%);
  }

  .confirm-message {
    margin: 0 0 12px;
    color: #e7e7ea;
  }

  .confirm-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .toggle.armed {
    border-color: #e0a26a;
    color: #e0a26a;
  }

  .close {
    margin-left: auto;
    background: none;
    border: 0;
    color: #8b8b95;
    font-size: 14px;
    line-height: 1;
    padding: 2px 5px;
  }

  .close:hover,
  .close:focus-visible {
    color: #e7e7ea;
  }

  ${LOUNGE_UI_STYLES}
`;

interface ConfirmParts {
  readonly backdrop: HTMLElement;
  readonly cancel: HTMLButtonElement;
  readonly confirm: HTMLButtonElement;
  readonly message: HTMLElement;
}

interface DialogParts {
  readonly confirm: ConfirmParts;
  readonly host: HTMLElement;
  readonly list: HTMLElement;
  readonly root: ShadowRoot;
  readonly scroll: HTMLElement;
  readonly status: HTMLElement;
  readonly checkOnStart: HTMLInputElement;
  readonly autoHideMenuBar: HTMLInputElement;
  readonly updateVersion: HTMLElement;
  readonly updateStatus: HTMLElement;
  readonly checkForUpdates: HTMLButtonElement;
  readonly installUpdate: HTMLButtonElement;
  readonly releasesLink: HTMLButtonElement;
}

/**
 * A rendered field control: the five field types map onto four shapes.
 *
 * `focus` is where the control's focus lives — the element a rebuild restores
 * focus to, and the one the field's `<label>` points at. It is the control
 * itself for the native shapes and the search input inside the `ui-combobox`
 * for the two combobox shapes.
 */
type FieldControl =
  | {
      readonly element: HTMLInputElement;
      readonly focus: HTMLInputElement;
      readonly kind: "input";
    }
  | {
      readonly element: HTMLSelectElement;
      readonly focus: HTMLSelectElement;
      readonly kind: "select";
    }
  | {
      readonly element: UiComboboxElement;
      readonly focus: HTMLInputElement;
      readonly kind: "search-select";
      readonly select: LoungeSearchSelectHandle;
    }
  | {
      readonly element: UiComboboxElement;
      readonly focus: HTMLInputElement;
      readonly kind: "multi-search-select";
      readonly select: LoungeMultiSearchSelectHandle;
    };

export interface SettingsDialogOptions {
  readonly document: Document;
  /** Sends one settings command; rejection is surfaced in the status line. */
  readonly sendSettings: (command: SettingsCommand) => Promise<void>;
  /** Sends one update command; rejection is surfaced in the status line. */
  readonly sendUpdate: (command: UpdateCommand) => Promise<void>;
  /** Sends one app preference command; rejection is surfaced in the status line. */
  readonly sendApp: (command: AppCommand) => Promise<void>;
  /** Subscribes to the main->page open command; returns a disposer. */
  readonly subscribeSettingsDialog: (
    handler: (command: SettingsDialogCommand) => void
  ) => () => void;
  /** Subscribes to plugin-state pushes; returns a disposer. */
  readonly subscribePluginState: (
    handler: (state: PluginState) => void
  ) => () => void;
  /** Subscribes to update-state pushes; returns a disposer. */
  readonly subscribeUpdateState: (
    handler: (state: UpdateState) => void
  ) => () => void;
  /** Subscribes to app-state pushes; returns a disposer. */
  readonly subscribeAppState: (
    handler: (state: AppState) => void
  ) => () => void;
  readonly warn: (message: string) => void;
}

export interface SettingsDialog {
  /** Removes the dialog and unsubscribes. Safe to call more than once. */
  readonly stop: () => void;
}

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const focusId = (pluginId: string, key?: string): string =>
  key === undefined ? `${pluginId}::toggle` : `${pluginId}::${key}`;

const readNumber = (input: HTMLInputElement): number | undefined => {
  const value = input.valueAsNumber;
  return Number.isFinite(value) ? value : undefined;
};

const asNumber = (value: JsonValue): number | undefined =>
  typeof value === "number" ? value : undefined;

const asBoolean = (value: JsonValue): boolean | undefined =>
  typeof value === "boolean" ? value : undefined;

const asStrings = (value: JsonValue): readonly string[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.every((entry) => typeof entry === "string") ? value : undefined;
};

/**
 * The caret of a text-shaped input, read structurally.
 *
 * `instanceof HTMLInputElement` is unavailable here (the unit-test seam runs
 * on Node, where that global does not exist), so the check is structural: a
 * control has a caret exactly when it answers `selectionStart` with a number.
 * That also excludes number inputs, whose Chromium caret API throws on write,
 * and checkboxes, which have no selection at all.
 */
interface SelectionView {
  readonly selectionEnd?: number | null;
  readonly selectionStart?: number | null;
  setSelectionRange?: (start: number, end: number) => void;
}

const readSelection = (
  element: Element | null
): { end: number; start: number } | undefined => {
  if (element === null) {
    return undefined;
  }
  const view = element as SelectionView;
  if (
    typeof view.selectionStart !== "number" ||
    typeof view.selectionEnd !== "number"
  ) {
    return undefined;
  }
  return { end: view.selectionEnd, start: view.selectionStart };
};

/** Puts a captured caret back; a control that refuses it keeps its own. */
const writeSelection = (
  element: Element | undefined,
  selection: { end: number; start: number }
): void => {
  if (element === undefined) {
    return;
  }
  const view = element as SelectionView;
  if (typeof view.setSelectionRange !== "function") {
    return;
  }
  try {
    view.setSelectionRange(selection.start, selection.end);
  } catch {
    // Losing the caret position is cosmetic; the value is already intact.
  }
};

const markFocus = <T extends HTMLElement>(
  element: T,
  pluginId: string,
  key?: string
): T => {
  element.dataset.focusId = focusId(pluginId, key);
  return element;
};

const asString = (value: JsonValue): string | undefined =>
  typeof value === "string" ? value : undefined;

/**
 * Starts the dialog component for one document.
 *
 * Nothing is added to the page until main sends `settings-dialog` open, so a
 * session that never opens settings pays no DOM cost.
 */
export const startSettingsDialog = (
  options: SettingsDialogOptions
): SettingsDialog => {
  const { document } = options;

  let parts: DialogParts | undefined;
  let pluginState: PluginState | undefined;
  let updateState: UpdateState | undefined;
  let appState: AppState | undefined;
  let renderedSignature = "";

  /** Capability plugins whose first click armed the second one. */
  const armed = new Set<string>();
  /** Live controls keyed by focus id: a rebuild reuses them instead of recreating. */
  const controls = new Map<string, FieldControl>();
  /** Pending debounce timers, keyed by focus id. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Focusable elements of the current build, keyed by focus id. */
  const focusables = new Map<string, HTMLElement>();

  /**
   * The focused element, resolved through the dialog's own shadow root.
   *
   * Every focus decision here must ask the shadow root, not `document`:
   * inside a shadow tree, `document.activeElement` reports the HOST element,
   * which has no focus id, so a `document`-based check never sees a focused
   * dialog control — that mistake is what made rebuilds drop focus and eat
   * keystrokes while the user typed. The fake DOM seam (and a not-yet-built
   * dialog) tracks focus on `document`, so that answer fills in when the
   * real root has none to give.
   */
  const activeElement = (): Element | null =>
    parts === undefined ? document.activeElement : parts.root.activeElement;

  const showStatus = (message: string, failed = false): void => {
    const status = parts?.status;
    if (status === undefined) {
      return;
    }
    status.textContent = message;
    status.className = failed ? "status error" : "status";
  };

  const sendSettingsCommand = async (
    command: SettingsCommand
  ): Promise<void> => {
    try {
      await options.sendSettings(command);
    } catch (error: unknown) {
      // Main is the only authority on a write; a refusal is reported, never
      // swallowed, and the snapshot that follows re-states the truth.
      showStatus(`${command.action} rejected: ${describeError(error)}`, true);
    }
  };

  const sendSettings = (command: SettingsCommand): void => {
    void sendSettingsCommand(command);
  };

  const sendUpdateCommand = async (command: UpdateCommand): Promise<void> => {
    try {
      await options.sendUpdate(command);
    } catch (error: unknown) {
      showStatus(`${command.action} rejected: ${describeError(error)}`, true);
    }
  };

  const sendUpdate = (command: UpdateCommand): void => {
    void sendUpdateCommand(command);
  };

  const sendAppCommand = async (command: AppCommand): Promise<void> => {
    try {
      await options.sendApp(command);
    } catch (error: unknown) {
      showStatus(`${command.action} rejected: ${describeError(error)}`, true);
    }
  };

  const sendApp = (command: AppCommand): void => {
    void sendAppCommand(command);
  };

  const sendConfig = (
    pluginId: string,
    path: string,
    value: SettingsCommand["value"]
  ): void => {
    sendSettings({ action: "set-config", path, pluginId, value });
  };

  interface PendingReset {
    readonly name: string;
    readonly pluginId: string;
    readonly returnFocus: HTMLElement | undefined;
  }

  let pendingReset: PendingReset | undefined;

  const openResetConfirm = (
    entry: PluginStateEntry,
    returnFocus: HTMLElement
  ): void => {
    const current = parts;
    if (current === undefined) {
      return;
    }
    pendingReset = { name: entry.name, pluginId: entry.id, returnFocus };
    current.confirm.message.textContent = `Reset ${entry.name} to its defaults? This restores every setting for this plugin and cannot be undone.`;
    current.confirm.backdrop.hidden = false;
    current.confirm.cancel.focus();
  };

  const closeResetConfirm = (restoreFocus: boolean): void => {
    const pending = pendingReset;
    pendingReset = undefined;
    if (parts !== undefined) {
      parts.confirm.backdrop.hidden = true;
    }
    if (restoreFocus && pending?.returnFocus !== undefined) {
      pending.returnFocus.focus();
    }
  };

  const debounce = (key: string, task: () => void): void => {
    const existing = timers.get(key);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        task();
      }, DEBOUNCE_MS)
    );
  };

  // --- fields ------------------------------------------------------------

  /**
   * Writes a stored-or-default value into an existing control.
   *
   * Skipped while the user is editing that control: the push that follows their
   * own debounced write carries the value they just sent, and replacing the field
   * mid-keystroke would stomp the rest of what they are typing.
   */
  /**
   * Whether the user's focus is inside this control.
   *
   * For the native shapes the control is one element, so the focused element is
   * the control; for a combobox it can also be the search input inside it, so
   * both are compared. A chip's remove button inside a multi control is not
   * checked: a rebuild there only re-applies the value, which the element
   * accepts without an event, so nothing the user did is lost.
   */
  const holdsFocus = (control: FieldControl): boolean => {
    const active = activeElement();
    return (
      active !== null &&
      (active === control.element || active === control.focus)
    );
  };

  /**
   * Writes a stored-or-default value into one of the three select shapes.
   *
   * Single-choice controls (native or combobox) fall back to the first offered
   * option when the stored value is one the descriptor no longer offers, so the
   * control never hides a config the plugin still holds. The multi control has
   * no such fallback on purpose: an unknown stored code simply is not picked,
   * and clearing is a real config write the next change sends.
   */
  const prefillSelect = (
    control: Extract<
      FieldControl,
      { kind: "select" | "search-select" | "multi-search-select" }
    >,
    field: Extract<SettingsField, { type: "select" | "multi-select" }>,
    value: JsonValue
  ): void => {
    if (control.kind === "multi-search-select") {
      if (field.type !== "multi-select") {
        return;
      }
      control.select.setValue(asStrings(value) ?? []);
      return;
    }
    if (field.type !== "select") {
      return;
    }
    const chosen = asString(value);
    const match = field.options.find((option) => option.value === chosen);
    if (control.kind === "search-select") {
      control.select.setValue(match?.value ?? field.options[0]?.value ?? null);
      return;
    }
    control.element.value = match?.value ?? field.options[0]?.value ?? "";
  };

  const prefill = (
    control: FieldControl,
    entry: PluginStateEntry,
    field: SettingsField
  ): void => {
    if (holdsFocus(control)) {
      return;
    }

    const value = effectiveFieldValue(entry, field.key);
    if (value === undefined || value === null) {
      return;
    }

    if (
      control.kind === "select" ||
      control.kind === "search-select" ||
      control.kind === "multi-search-select"
    ) {
      if (field.type === "select" || field.type === "multi-select") {
        prefillSelect(control, field, value);
      }
      return;
    }

    const { element: input } = control;

    if (field.type === "boolean") {
      const checked = asBoolean(value);
      if (checked !== undefined) {
        input.checked = checked;
      }
      return;
    }

    if (field.type === "number") {
      const number = asNumber(value);
      if (number !== undefined) {
        input.value = formatNumber(number, field.step);
      }
      return;
    }

    const text = asString(value);
    if (text !== undefined) {
      input.value = text;
    }
  };

  const numberInput = (
    entry: PluginStateEntry,
    field: SettingsField
  ): FieldControl => {
    const input = markFocus(
      document.createElement("input"),
      entry.id,
      field.key
    );
    input.type = "number";
    if (field.type === "number") {
      if (field.min !== undefined) {
        input.min = String(field.min);
      }
      if (field.max !== undefined) {
        input.max = String(field.max);
      }
      input.step = field.step === undefined ? "any" : String(field.step);
    }
    input.addEventListener("input", () => {
      debounce(input.dataset.focusId ?? field.key, () => {
        const value = readNumber(input);
        if (value !== undefined) {
          sendConfig(entry.id, field.key, value);
        }
      });
    });
    return { element: input, focus: input, kind: "input" };
  };

  const textInput = (
    entry: PluginStateEntry,
    field: SettingsField
  ): FieldControl => {
    const input = markFocus(
      document.createElement("input"),
      entry.id,
      field.key
    );
    input.type = "text";
    input.addEventListener("input", () => {
      debounce(input.dataset.focusId ?? field.key, () => {
        sendConfig(entry.id, field.key, input.value);
      });
    });
    return { element: input, focus: input, kind: "input" };
  };

  const checkboxInput = (
    entry: PluginStateEntry,
    field: SettingsField
  ): FieldControl => {
    const input = markFocus(
      document.createElement("input"),
      entry.id,
      field.key
    );
    input.type = "checkbox";
    input.addEventListener("change", () => {
      sendConfig(entry.id, field.key, input.checked);
    });
    return { element: input, focus: input, kind: "input" };
  };

  const selectInput = (
    entry: PluginStateEntry,
    field: SettingsField
  ): FieldControl => {
    const select = markFocus(
      document.createElement("select"),
      entry.id,
      field.key
    );

    // A placeholder first: nothing is selected until the user picks, so opening
    // the dialog never writes a value the user did not choose.
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "—";
    placeholder.disabled = true;
    placeholder.selected = true;
    select.append(placeholder);

    if (field.type === "select") {
      for (const option of field.options) {
        const element = document.createElement("option");
        element.value = option.value;
        element.textContent = option.label;
        select.append(element);
      }
    }

    select.addEventListener("change", () => {
      if (select.value !== "") {
        sendConfig(entry.id, field.key, select.value);
      }
    });
    return { element: select, focus: select, kind: "select" };
  };

  /** The descriptor's single-choice select variant, as the callers narrow it. */
  type SelectField = Extract<SettingsField, { type: "select" }>;
  /** The descriptor's many-choice select variant, likewise. */
  type MultiSelectField = Extract<SettingsField, { type: "multi-select" }>;

  /**
   * A single-choice select rendered as a searchable combobox.
   *
   * For descriptors that ask for it (`searchable: true`) — the translation
   * target's 249 choices are unfindable in a closed dropdown. The control
   * writes through `@lounge/ui`'s handle: `valuechange` carries the user's
   * pick, and the value written by `prefill` fires no event, so a rebuild
   * cannot echo into a config write.
   */
  const searchSelectInput = (
    entry: PluginStateEntry,
    field: SelectField
  ): FieldControl => {
    const select = createSearchSelect(document, {
      ariaLabel: field.label,
      placeholder: SEARCH_SELECT_PLACEHOLDER,
    });
    markFocus(select.root, entry.id, field.key);
    const input = markFocus(select.input, entry.id, field.key);
    select.setOptions(field.options);

    select.onValue((value) => {
      // A cleared box keeps the stored value: the field has no meaningful
      // empty state, and a null pick is the user reopening the list, not
      // unsetting the config.
      if (value !== null) {
        sendConfig(entry.id, field.key, value);
      }
    });
    return {
      element: select.root,
      focus: input,
      kind: "search-select",
      select,
    };
  };

  /**
   * A many-choice select rendered as a searchable, chip-based combobox.
   *
   * Replaces the old native listbox: chips show the picked languages, typing
   * filters the rest, Backspace in an empty input removes the last chip. The
   * event's array is sent as-is — an empty one included, because clearing
   * every choice is a real config write, not a no-op.
   */
  const multiSearchSelectInput = (
    entry: PluginStateEntry,
    field: MultiSelectField
  ): FieldControl => {
    const select = createMultiSearchSelect(document, {
      ariaLabel: field.label,
      placeholder: SEARCH_MULTI_PLACEHOLDER,
    });
    markFocus(select.root, entry.id, field.key);
    const input = markFocus(select.input, entry.id, field.key);
    select.setOptions(field.options);

    select.onValue((value) => {
      sendConfig(entry.id, field.key, [...value]);
    });
    return {
      element: select.root,
      focus: input,
      kind: "multi-search-select",
      select,
    };
  };

  const createControl = (
    entry: PluginStateEntry,
    field: SettingsField
  ): FieldControl => {
    switch (field.type) {
      case "boolean": {
        return checkboxInput(entry, field);
      }
      case "select": {
        return field.searchable === true
          ? searchSelectInput(entry, field)
          : selectInput(entry, field);
      }
      case "multi-select": {
        return multiSearchSelectInput(entry, field);
      }
      case "string": {
        return textInput(entry, field);
      }
      case "number": {
        return numberInput(entry, field);
      }
      default: {
        return textInput(entry, field);
      }
    }
  };

  /**
   * The control for one field: created once, then reused.
   *
   * A rebuilt card reuses the control it already has, so a snapshot push can never
   * replace the element the user is typing in; the enabled state and the displayed
   * value are re-applied in place instead.
   */
  const controlFor = (
    entry: PluginStateEntry,
    field: SettingsField
  ): FieldControl => {
    const id = focusId(entry.id, field.key);
    const cached = controls.get(id);
    const control = cached ?? createControl(entry, field);
    controls.set(id, control);

    control.element.disabled = !entry.enabled;
    prefill(control, entry, field);
    return control;
  };

  const fieldRow = (
    entry: PluginStateEntry,
    field: SettingsField
  ): HTMLElement => {
    const row = document.createElement("div");
    row.className = "field";

    const label = document.createElement("label");
    label.textContent = field.label;
    const id = focusId(entry.id, field.key);
    const control = controlFor(entry, field);
    // The id and the label go on the focus element — the control itself for the
    // native shapes, the search input inside a `ui-combobox` for the others —
    // so clicking the label lands where the user types.
    control.focus.id = id;
    label.htmlFor = id;
    focusables.set(id, control.focus);

    row.append(label, control.element);
    return row;
  };

  // --- cards -------------------------------------------------------------

  const sendEnabled = (
    pluginId: string,
    enabled: boolean,
    confirmedWarning: boolean
  ): void => {
    showStatus(enabled ? `disabling ${pluginId}…` : `enabling ${pluginId}…`);

    if (enabled) {
      sendSettings({ action: "disable", pluginId });
      return;
    }

    // Main refuses an injecting plugin's enable without this flag, so it goes out
    // only when a click really confirmed the warning; a plain plugin says nothing.
    sendSettings(
      confirmedWarning
        ? { action: "enable", confirmedWarning: true, pluginId }
        : { action: "enable", pluginId }
    );
  };

  const toggle = (entry: PluginStateEntry): HTMLElement => {
    const button = markFocus(document.createElement("button"), entry.id);
    const outcome = toggleOutcome(entry, armed.has(entry.id));
    button.className = toggleClassName(entry, armed.has(entry.id));
    button.type = "button";
    button.textContent = toggleButtonLabel(entry, armed.has(entry.id));
    button.title = toggleButtonTitle(entry, armed.has(entry.id));
    button.addEventListener("click", () => {
      // A page-injecting plugin costs a second click, every time it is enabled:
      // the first one only turns the button into "Confirm enable".
      if (outcome === "arm") {
        armed.add(entry.id);
        rebuild();
        return;
      }
      // Main refuses to enable an injecting plugin unless this click is the one
      // that confirmed the warning, so the arm is read here before it is dropped:
      // the next enable starts unarmed and asks again.
      const confirmedWarning = armed.has(entry.id);
      armed.delete(entry.id);
      sendEnabled(entry.id, entry.enabled, confirmedWarning);
    });
    focusables.set(focusId(entry.id), button);
    return button;
  };

  const resetButton = (entry: PluginStateEntry): HTMLElement => {
    const button = document.createElement("button");
    button.className = "reset danger";
    button.type = "button";
    button.textContent = "Reset to defaults";
    button.title = "Reset this plugin's settings to their schema defaults";
    button.addEventListener("click", () => {
      openResetConfirm(entry, button);
    });
    return button;
  };

  const openPanelButton = (entry: PluginStateEntry): HTMLElement => {
    const button = document.createElement("button");
    button.className = "open-panel";
    button.type = "button";
    button.textContent = "Open panel";
    button.title = "Open this plugin's panel";
    button.addEventListener("click", () => {
      sendSettings({ action: "open-panel", pluginId: entry.id });
    });
    return button;
  };

  const warningBadge = (warning: string): HTMLElement => {
    const badge = document.createElement("span");
    badge.className = "inject-warning";
    badge.setAttribute("tabindex", "0");
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", `Injection warning: ${warning}`);
    badge.dataset.tip = warning;
    badge.textContent = "!";
    return badge;
  };

  const card = (entry: PluginStateEntry): HTMLElement => {
    const container = document.createElement("section");
    container.className = entry.enabled ? "plugin" : "plugin off";

    const head = document.createElement("div");
    head.className = "head";

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = entry.name;
    head.append(name);
    if (entry.warning !== undefined) {
      // The marker and the warning are one element: a marker without the
      // reason, or a reason buried in the description, would either nag or get
      // skimmed. The full text lives in the tooltip the marker owns.
      head.append(warningBadge(entry.warning));
    }
    head.append(toggle(entry));
    container.append(head);

    if (entry.description !== undefined) {
      const description = document.createElement("p");
      description.className = "description";
      description.textContent = entry.description;
      container.append(description);
    }

    const failed = failedToStartLabel(entry.failedToStart);
    if (failed !== undefined) {
      const badge = document.createElement("p");
      badge.className = "failed";
      badge.textContent = failed;
      container.append(badge);
    }

    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(resetButton(entry));
    if (entry.enabled && entry.hasPanel === true) {
      actions.append(openPanelButton(entry));
    }

    const fields = entry.settings?.fields ?? [];
    if (fields.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "No editable settings.";
      container.append(empty, actions);
      return container;
    }

    const body = document.createElement("div");
    body.className = "fields";
    for (const field of fields) {
      body.append(fieldRow(entry, field));
    }
    container.append(body, actions);

    return container;
  };

  // --- rendering ---------------------------------------------------------

  const focusedId = (): string | undefined => {
    const active = activeElement();
    return active instanceof HTMLElement ? active.dataset.focusId : undefined;
  };

  /**
   * Rebuilds the list, keeping the caret where it was.
   *
   * Restoring by focus id instead of diffing nodes keeps this small; skipping an
   * identical snapshot entirely (in `renderPlugins`) is what makes it non-janky,
   * because a push caused by something else can never interrupt typing.
   */
  const rebuild = (): void => {
    const current = parts;
    if (current === undefined || pluginState === undefined) {
      return;
    }
    const previous = focusedId();
    const active = activeElement();
    const selection = readSelection(active);
    const { scrollTop } = current.scroll;

    focusables.clear();
    current.list.replaceChildren(
      ...pluginState.plugins.map((entry) => card(entry))
    );

    if (previous !== undefined) {
      const restored = focusables.get(previous);
      restored?.focus();
      // Re-inserting the element resets the caret; typing continues where it
      // was, so the selection is put back with the focus.
      if (selection !== undefined) {
        writeSelection(restored, selection);
      }
    }

    current.scroll.scrollTop = scrollTop;
    showStatus(
      `${pluginState.plugins.length} plugins · ${
        pluginState.plugins.filter((entry) => entry.enabled).length
      } enabled`
    );
  };

  const renderPlugins = (): void => {
    const current = parts;
    if (current === undefined || pluginState === undefined) {
      return;
    }
    const next = pluginState.plugins;

    if (next.length === 0) {
      focusables.clear();
      current.list.replaceChildren();
      renderedSignature = "empty";
      showStatus("no plugins registered");
      return;
    }

    const signature = JSON.stringify(next);
    if (signature === renderedSignature) {
      return;
    }
    renderedSignature = signature;
    rebuild();
  };

  const applyUpdateState = (): void => {
    const current = parts;
    if (current === undefined || updateState === undefined) {
      return;
    }

    // Skip the checkbox while it holds focus, for the same reason a plugin field
    // is: the push that follows the user's own click carries the value they sent,
    // and re-applying it mid-interaction would only fight the control.
    if (activeElement() !== current.checkOnStart) {
      current.checkOnStart.checked = updateState.checkOnStart;
    }

    current.updateVersion.textContent = `Installed version ${updateState.currentVersion}`;
    const statusView = updateStatusView(updateState);
    current.updateStatus.textContent = statusView.text;
    current.updateStatus.className =
      statusView.tone === "normal"
        ? "update-status"
        : `update-status ${statusView.tone}`;
    current.checkForUpdates.disabled = !canCheckNow(updateState);
    current.checkForUpdates.textContent = checkButtonLabel(updateState);
    current.checkForUpdates.title = updateState.canUpdate
      ? "Check GitHub Releases for a newer version"
      : "Updates are not available in this build";
    const showInstall = showInstallAction(updateState);
    current.installUpdate.hidden = !showInstall;
    current.installUpdate.disabled = !showInstall;
    current.installUpdate.textContent = installActionLabel(updateState);
  };

  const applyAppState = (): void => {
    const current = parts;
    if (current === undefined || appState === undefined) {
      return;
    }

    // Same focus rule as the updates checkbox: the user's own click already
    // moved it, and the echo of that write must not fight the control.
    if (activeElement() !== current.autoHideMenuBar) {
      current.autoHideMenuBar.checked = appState.menuAutoHide;
    }
  };

  // --- lifecycle ---------------------------------------------------------

  const updatesCard = (): {
    readonly card: HTMLElement;
    readonly checkOnStart: HTMLInputElement;
    readonly updateVersion: HTMLElement;
    readonly updateStatus: HTMLElement;
    readonly checkForUpdates: HTMLButtonElement;
    readonly installUpdate: HTMLButtonElement;
    readonly releasesLink: HTMLButtonElement;
  } => {
    const container = document.createElement("section");
    container.className = "plugin";

    const head = document.createElement("div");
    head.className = "head";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = "Updates";
    head.append(name);
    container.append(head);

    const description = document.createElement("p");
    description.className = "description";
    description.textContent =
      "Checks GitHub Releases for a new version. Nothing is downloaded or installed without your action.";
    container.append(description);

    const version = document.createElement("p");
    version.className = "update-version";
    version.textContent = "Installed version";
    container.append(version);

    const status = document.createElement("p");
    status.className = "update-status";
    status.setAttribute("role", "status");
    container.append(status);

    const actions = document.createElement("div");
    actions.className = "actions";

    const check = document.createElement("button");
    check.type = "button";
    check.textContent = "Check for updates";
    check.addEventListener("click", () => {
      sendUpdate({ action: "check" });
    });

    const install = document.createElement("button");
    install.className = "primary";
    install.type = "button";
    install.textContent = "Download & install";
    install.hidden = true;
    install.addEventListener("click", () => {
      sendUpdate({ action: "install" });
    });

    const releases = document.createElement("button");
    releases.className = "link";
    releases.type = "button";
    releases.textContent = "Release notes on GitHub";
    releases.addEventListener("click", () => {
      sendUpdate({ action: "open-releases" });
    });

    actions.append(check, install, releases);
    container.append(actions);

    const row = document.createElement("div");
    row.className = "field";
    const label = document.createElement("label");
    label.textContent = "Check for updates on start";
    const box = document.createElement("input");
    box.id = "lounge-check-on-start";
    box.type = "checkbox";
    label.htmlFor = box.id;
    box.addEventListener("change", () => {
      sendUpdate({ action: "set-check-on-start", value: box.checked });
    });
    row.append(label, box);
    container.append(row);

    return {
      card: container,
      checkForUpdates: check,
      checkOnStart: box,
      installUpdate: install,
      releasesLink: releases,
      updateStatus: status,
      updateVersion: version,
    };
  };

  const menuCard = (): {
    readonly card: HTMLElement;
    readonly autoHideMenuBar: HTMLInputElement;
  } => {
    const container = document.createElement("section");
    container.className = "plugin";

    const head = document.createElement("div");
    head.className = "head";
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = "Menu bar";
    head.append(name);
    container.append(head);

    const description = document.createElement("p");
    description.className = "description";
    description.textContent =
      "The application menu sits at the top of the window. Auto-hide keeps it out of the way until you press Alt.";
    container.append(description);

    const row = document.createElement("div");
    row.className = "field";
    const label = document.createElement("label");
    label.textContent = "Auto-hide menu bar";
    const box = document.createElement("input");
    box.id = "lounge-menu-auto-hide";
    box.type = "checkbox";
    label.htmlFor = box.id;
    box.addEventListener("change", () => {
      sendApp({ action: "set-menu-auto-hide", value: box.checked });
    });
    row.append(label, box);
    container.append(row);

    return { autoHideMenuBar: box, card: container };
  };

  const build = (): DialogParts => {
    const host = document.createElement("div");
    host.id = HOST_ID;

    const root = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = STYLES;

    const panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "false");
    panel.setAttribute("aria-label", "Settings");

    const header = document.createElement("header");
    header.className = "header";

    const title = document.createElement("h1");
    title.textContent = "Settings";

    const close = document.createElement("button");
    close.className = "close";
    close.type = "button";
    close.textContent = "×";
    close.title = "Close settings";
    close.setAttribute("aria-label", "Close settings");
    close.addEventListener("click", closeDialog);

    header.append(title, close);

    const scroll = document.createElement("div");
    scroll.className = "scroll";

    const appHeading = document.createElement("h2");
    appHeading.textContent = "App";
    const app = document.createElement("div");
    const updates = updatesCard();
    const menu = menuCard();
    app.append(updates.card, menu.card);

    const pluginsHeading = document.createElement("h2");
    pluginsHeading.textContent = "Plugins";
    const status = document.createElement("p");
    status.className = "status";
    status.textContent = "connecting…";
    const list = document.createElement("div");
    list.className = "plugins";

    scroll.append(appHeading, app, pluginsHeading, status, list);

    const backdrop = document.createElement("div");
    backdrop.className = "confirm-backdrop";
    backdrop.hidden = true;

    const confirmBox = document.createElement("section");
    confirmBox.className = "confirm";
    confirmBox.setAttribute("role", "alertdialog");
    confirmBox.setAttribute("aria-modal", "true");
    confirmBox.setAttribute("aria-label", "Confirm reset");

    const confirmMessage = document.createElement("p");
    confirmMessage.className = "confirm-message";

    const confirmCancel = document.createElement("button");
    confirmCancel.type = "button";
    confirmCancel.textContent = "Cancel";
    confirmCancel.addEventListener("click", () => {
      closeResetConfirm(true);
    });

    const confirmReset = document.createElement("button");
    confirmReset.type = "button";
    confirmReset.className = "danger";
    confirmReset.textContent = "Reset settings";
    confirmReset.addEventListener("click", () => {
      const pending = pendingReset;
      if (pending === undefined) {
        return;
      }
      closeResetConfirm(false);
      showStatus(`resetting ${pending.pluginId}…`);
      sendSettings({ action: "reset-config", pluginId: pending.pluginId });
    });

    const confirmActions = document.createElement("div");
    confirmActions.className = "confirm-actions";
    confirmActions.append(confirmCancel, confirmReset);
    confirmBox.append(confirmMessage, confirmActions);
    backdrop.append(confirmBox);

    panel.append(header, scroll, backdrop);
    root.append(style, panel);

    return {
      autoHideMenuBar: menu.autoHideMenuBar,
      checkForUpdates: updates.checkForUpdates,
      checkOnStart: updates.checkOnStart,
      confirm: {
        backdrop,
        cancel: confirmCancel,
        confirm: confirmReset,
        message: confirmMessage,
      },
      host,
      installUpdate: updates.installUpdate,
      list,
      releasesLink: updates.releasesLink,
      root,
      scroll,
      status,
      updateStatus: updates.updateStatus,
      updateVersion: updates.updateVersion,
    };
  };

  const openDialog = (): void => {
    if (parts !== undefined) {
      applyUpdateState();
      applyAppState();
      renderPlugins();
      return;
    }

    renderedSignature = "";
    parts = build();
    (document.body ?? document.documentElement).append(parts.host);
    applyUpdateState();
    applyAppState();
    renderPlugins();
  };

  const closeDialog = (): void => {
    const current = parts;
    if (current === undefined) {
      return;
    }
    current.host.remove();
    parts = undefined;
    renderedSignature = "";
    pendingReset = undefined;
    armed.clear();
    focusables.clear();
    for (const timer of timers.values()) {
      clearTimeout(timer);
    }
    timers.clear();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || parts === undefined) {
      return;
    }
    if (pendingReset !== undefined) {
      closeResetConfirm(true);
      return;
    }
    closeDialog();
  };

  const disposers: (() => void)[] = [];

  const track = (label: string, subscribe: () => () => void): void => {
    try {
      disposers.push(subscribe());
    } catch {
      options.warn(`settings dialog could not subscribe to ${label}`);
    }
  };

  try {
    document.addEventListener("keydown", onKeyDown);
  } catch {
    options.warn("settings dialog could not listen for Escape");
  }

  track("settings-dialog", () =>
    options.subscribeSettingsDialog((command) => {
      if (command.action === "open") {
        openDialog();
      }
    })
  );
  track("plugin-state", () =>
    options.subscribePluginState((state) => {
      pluginState = state;
      renderPlugins();
    })
  );
  track("update-state", () =>
    options.subscribeUpdateState((state) => {
      updateState = state;
      applyUpdateState();
    })
  );
  track("app-state", () =>
    options.subscribeAppState((state) => {
      appState = state;
      applyAppState();
    })
  );

  return {
    stop: () => {
      for (const dispose of disposers) {
        dispose();
      }
      disposers.length = 0;
      document.removeEventListener("keydown", onKeyDown);
      closeDialog();
    },
  };
};
