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
 * Like the update toast (`@lounge/ui/update-toast`), this is one of the app's two narrow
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

/**
 * Keeps wheel scrolling inside the dialog: the content and sidebar scroll
 * natively (with `overscroll-behavior: contain`), while wheel gestures over the
 * header, padding or confirm overlay must never scroll the host page.
 */
const preventBackgroundWheel = (event: WheelEvent): void => {
  const { target } = event;
  if (
    !(target instanceof Element) ||
    target.closest(
      ".lounge-ui-settings-sidebar, .lounge-ui-settings-content"
    ) === null
  ) {
    event.preventDefault();
  }
};

const THEME_MODES = [
  { label: "System", value: "system" },
  { label: "Dark", value: "dark" },
  { label: "Light", value: "light" },
] as const;

type ThemeModeValue = (typeof THEME_MODES)[number]["value"];

const isThemeMode = (value: string): value is ThemeModeValue =>
  THEME_MODES.some((entry) => entry.value === value);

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
    width: min(880px, calc(100vw - 32px));
    height: min(620px, calc(100vh - 64px));
    color: var(--foreground);
    font: 12px/1.5 var(--font-sans);
    text-align: left;
    /* No layout containment: it would make this host the containing block
     * for the design system's fixed-position popup, which renders in the top
     * layer and must size itself against the viewport. */
  }

  * {
    box-sizing: border-box;
  }

  ${LOUNGE_UI_STYLES}

  /* Narrow windows now reach 400 DIP: let field controls and card actions
   * wrap onto their own line instead of overflowing the panel's clip. */
  @media (max-width: 520px) {
    .lounge-ui-field {
      flex-wrap: wrap;
      align-items: flex-start;
    }

    .lounge-ui-field > label {
      flex: 1 1 auto;
      min-width: 0;
    }

    .lounge-ui-field > .lounge-ui-input,
    .lounge-ui-field > input[type="number"],
    .lounge-ui-field > input[type="text"],
    .lounge-ui-field > select,
    .lounge-ui-field .lounge-ui-row {
      flex: 1 1 100%;
      min-width: 0;
    }

    .lounge-ui-actions {
      flex-wrap: wrap;
    }

    .lounge-ui-card-head {
      flex-wrap: wrap;
    }
  }
`;

interface ConfirmParts {
  readonly backdrop: HTMLElement;
  readonly cancel: HTMLButtonElement;
  readonly confirm: HTMLButtonElement;
  readonly message: HTMLElement;
}

interface DialogParts {
  readonly appearanceView: HTMLElement;
  readonly confirm: ConfirmParts;
  readonly content: HTMLElement;
  readonly customTheme: HTMLInputElement;
  readonly generalView: HTMLElement;
  readonly host: HTMLElement;
  readonly menuCard: HTMLElement;
  readonly pluginViews: HTMLElement;
  readonly root: ShadowRoot;
  readonly sidebar: HTMLElement;
  readonly status: HTMLElement;
  readonly themeModeSelect: HTMLSelectElement;
  readonly checkOnStart: HTMLInputElement;
  readonly autoHideMenuBar: HTMLInputElement;
  readonly resumeOnStart: HTMLInputElement;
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
  let activePane: "appearance" | "general" = "general";
  let activePluginId: string | undefined;
  let lastViewKey = "";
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
    status.hidden = message === "";
    status.className = failed
      ? "lounge-ui-status lounge-ui-status--error"
      : "lounge-ui-status";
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
    input.className = "lounge-ui-input";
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
    input.className = "lounge-ui-input";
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
    select.className = "lounge-ui-input";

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
    row.className = "lounge-ui-field";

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
    button.className = `lounge-ui-button lounge-ui-button--outline lounge-ui-toggle ${toggleClassName(entry, armed.has(entry.id))}`;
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
    button.className = "lounge-ui-button lounge-ui-button--destructive";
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
    button.className = "lounge-ui-button lounge-ui-button--outline";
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
    badge.className = "lounge-ui-warning-bubble";
    badge.setAttribute("tabindex", "0");
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", `Injection warning: ${warning}`);
    badge.dataset.tip = warning;
    badge.textContent = "!";
    return badge;
  };

  const card = (entry: PluginStateEntry): HTMLElement => {
    const container = document.createElement("section");
    container.className = entry.enabled
      ? "lounge-ui-card"
      : "lounge-ui-card lounge-ui-card--off";

    const head = document.createElement("div");
    head.className = "lounge-ui-card-head";

    const name = document.createElement("span");
    name.className = "lounge-ui-card-title";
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
      description.className = "lounge-ui-card-description";
      description.textContent = entry.description;
      container.append(description);
    }

    const failed = failedToStartLabel(entry.failedToStart);
    if (failed !== undefined) {
      const badge = document.createElement("p");
      badge.className = "lounge-ui-failed";
      badge.textContent = failed;
      container.append(badge);
    }

    const actions = document.createElement("div");
    actions.className = "lounge-ui-actions";
    actions.append(resetButton(entry));
    if (entry.enabled && entry.hasPanel === true) {
      actions.append(openPanelButton(entry));
    }

    const fields = entry.settings?.fields ?? [];
    if (fields.length === 0) {
      const empty = document.createElement("p");
      empty.className = "lounge-ui-empty";
      empty.textContent = "No editable settings.";
      container.append(empty, actions);
      return container;
    }

    const body = document.createElement("div");
    body.className = "lounge-ui-fields";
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

  const sidebarItem = (
    label: string,
    key: string,
    selected: boolean,
    onSelect: () => void
  ): HTMLElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lounge-ui-settings-nav-item";
    if (selected) {
      button.setAttribute("aria-current", "page");
    }
    button.textContent = label;
    const id = focusId("view", key);
    button.dataset.focusId = id;
    focusables.set(id, button);
    button.addEventListener("click", onSelect);
    return button;
  };

  const sidebarGroup = (
    title: string,
    children: readonly HTMLElement[]
  ): HTMLElement => {
    const group = document.createElement("section");
    group.className = "lounge-ui-settings-group";
    const heading = document.createElement("h2");
    heading.className = "lounge-ui-settings-group-title";
    heading.textContent = title;
    group.append(heading, ...children);
    return group;
  };

  const sidebarEmpty = (message: string): HTMLElement => {
    const empty = document.createElement("p");
    empty.className = "lounge-ui-settings-empty-nav";
    empty.textContent = message;
    return empty;
  };

  /**
   * Rebuilds the sidebar and views, keeping the caret where it was.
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
    const sidebarScroll = current.sidebar.scrollTop;
    const contentScroll = current.content.scrollTop;
    const { plugins } = pluginState;
    const selectedEntry =
      activePluginId === undefined
        ? undefined
        : plugins.find((entry) => entry.id === activePluginId);
    if (activePluginId !== undefined && selectedEntry === undefined) {
      activePluginId = undefined;
    }
    const builtinSelected = selectedEntry === undefined;
    const viewKey = selectedEntry?.id ?? activePane;

    focusables.clear();
    const generalItem = sidebarItem(
      "General",
      "general",
      builtinSelected && activePane === "general",
      () => {
        activePluginId = undefined;
        activePane = "general";
        rebuild();
      }
    );
    const appearanceItem = sidebarItem(
      "Appearance",
      "appearance",
      builtinSelected && activePane === "appearance",
      () => {
        activePluginId = undefined;
        activePane = "appearance";
        rebuild();
      }
    );
    const coreItems = plugins
      .toSorted((left, right) => left.name.localeCompare(right.name))
      .map((entry) =>
        sidebarItem(
          entry.name,
          entry.id,
          selectedEntry?.id === entry.id,
          () => {
            activePluginId = entry.id;
            rebuild();
          }
        )
      );
    const coreGroup = sidebarGroup(
      "Core plugins",
      coreItems.length === 0
        ? [sidebarEmpty("No core plugins installed.")]
        : coreItems
    );
    const externalGroup = sidebarGroup("External plugins", [
      sidebarEmpty("No external plugins installed."),
    ]);
    current.sidebar.replaceChildren(
      sidebarGroup("Options", [generalItem, appearanceItem]),
      coreGroup,
      externalGroup
    );

    current.generalView.hidden = !(builtinSelected && activePane === "general");
    current.appearanceView.hidden = !(
      builtinSelected && activePane === "appearance"
    );
    current.pluginViews.hidden = selectedEntry === undefined;
    current.pluginViews.replaceChildren(
      ...plugins.map((entry) => {
        const view = document.createElement("section");
        view.className = "lounge-ui-settings-view";
        view.hidden = entry.id !== selectedEntry?.id;
        view.append(card(entry));
        return view;
      })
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

    current.sidebar.scrollTop = sidebarScroll;
    current.content.scrollTop = viewKey === lastViewKey ? contentScroll : 0;
    lastViewKey = viewKey;
    showStatus("");
  };

  const renderPlugins = (): void => {
    const current = parts;
    if (current === undefined || pluginState === undefined) {
      return;
    }
    const next = pluginState.plugins;

    if (next.length === 0) {
      rebuild();
      renderedSignature = "empty";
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
        ? "lounge-ui-status"
        : `lounge-ui-status lounge-ui-status--${statusView.tone}`;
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

    // macOS uses the system menu bar; auto-hide is meaningless there.
    current.menuCard.hidden = appState.isMac;
    // Same focus rule as the updates checkbox: the user's own click already
    // moved it, and the echo of that write must not fight the control.
    if (activeElement() !== current.autoHideMenuBar) {
      current.autoHideMenuBar.checked = appState.menuAutoHide;
    }
    if (activeElement() !== current.resumeOnStart) {
      current.resumeOnStart.checked = appState.resumeOnStart;
    }
    if (activeElement() !== current.customTheme) {
      current.customTheme.checked = appState.customTheme;
    }
    if (activeElement() !== current.themeModeSelect) {
      current.themeModeSelect.value = appState.themeMode;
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
    container.className = "lounge-ui-card";

    const head = document.createElement("div");
    head.className = "lounge-ui-card-head";
    const name = document.createElement("span");
    name.className = "lounge-ui-card-title";
    name.textContent = "Updates";
    head.append(name);
    container.append(head);

    const description = document.createElement("p");
    description.className = "lounge-ui-card-description";
    description.textContent =
      "Checks GitHub Releases for a new version. Nothing is downloaded or installed without your action.";
    container.append(description);

    const version = document.createElement("p");
    version.className = "lounge-ui-hint";
    version.textContent = "Installed version";
    container.append(version);

    const status = document.createElement("p");
    status.className = "lounge-ui-status";
    status.setAttribute("role", "status");
    container.append(status);

    const actions = document.createElement("div");
    actions.className = "lounge-ui-actions";

    const check = document.createElement("button");
    check.className = "lounge-ui-button lounge-ui-button--outline";
    check.type = "button";
    check.textContent = "Check for updates";
    check.addEventListener("click", () => {
      sendUpdate({ action: "check" });
    });

    const install = document.createElement("button");
    install.className = "lounge-ui-button lounge-ui-button--default";
    install.type = "button";
    install.textContent = "Download & install";
    install.hidden = true;
    install.addEventListener("click", () => {
      sendUpdate({ action: "install" });
    });

    const releases = document.createElement("button");
    releases.className = "lounge-ui-link";
    releases.type = "button";
    releases.textContent = "Release notes on GitHub";
    releases.addEventListener("click", () => {
      sendUpdate({ action: "open-releases" });
    });

    actions.append(check, install, releases);
    container.append(actions);

    const row = document.createElement("div");
    row.className = "lounge-ui-field";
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
    container.className = "lounge-ui-card";

    const head = document.createElement("div");
    head.className = "lounge-ui-card-head";
    const name = document.createElement("span");
    name.className = "lounge-ui-card-title";
    name.textContent = "Menu bar";
    head.append(name);
    container.append(head);

    const description = document.createElement("p");
    description.className = "lounge-ui-card-description";
    description.textContent =
      "The application menu sits at the top of the window. Auto-hide keeps it out of the way until you press Alt.";
    container.append(description);

    const row = document.createElement("div");
    row.className = "lounge-ui-field";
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

  const resumeCard = (): {
    readonly card: HTMLElement;
    readonly resumeOnStart: HTMLInputElement;
  } => {
    const container = document.createElement("section");
    container.className = "lounge-ui-card";

    const head = document.createElement("div");
    head.className = "lounge-ui-card-head";
    const name = document.createElement("span");
    name.className = "lounge-ui-card-title";
    name.textContent = "Resume where you left off";
    head.append(name);
    container.append(head);

    const description = document.createElement("p");
    description.className = "lounge-ui-card-description";
    description.textContent =
      "Open the last page you were on when the app starts. Window size and position are always remembered.";
    container.append(description);

    const row = document.createElement("div");
    row.className = "lounge-ui-field";
    const label = document.createElement("label");
    label.textContent = "Remember the last page";
    const box = document.createElement("input");
    box.id = "lounge-resume-on-start";
    box.type = "checkbox";
    label.htmlFor = box.id;
    box.addEventListener("change", () => {
      sendApp({ action: "set-resume-on-start", value: box.checked });
    });
    row.append(label, box);
    container.append(row);

    return { card: container, resumeOnStart: box };
  };

  const appearanceCards = (): {
    readonly customTheme: HTMLInputElement;
    readonly modeCard: HTMLElement;
    readonly themeCard: HTMLElement;
    readonly themeModeSelect: HTMLSelectElement;
  } => {
    const themeCard = document.createElement("section");
    themeCard.className = "lounge-ui-card";

    const themeHead = document.createElement("div");
    themeHead.className = "lounge-ui-card-head";
    const themeTitle = document.createElement("span");
    themeTitle.className = "lounge-ui-card-title";
    themeTitle.textContent = "Custom theme";
    themeHead.append(themeTitle);
    themeCard.append(themeHead);

    const themeDescription = document.createElement("p");
    themeDescription.className = "lounge-ui-card-description";
    themeDescription.textContent =
      "Use the colors from theme.json in the app's data folder to theme the interface and pages.";
    themeCard.append(themeDescription);

    const themeRow = document.createElement("div");
    themeRow.className = "lounge-ui-field";
    const themeLabel = document.createElement("label");
    themeLabel.textContent = "Use custom theme";
    const customTheme = document.createElement("input");
    customTheme.id = "lounge-custom-theme";
    customTheme.type = "checkbox";
    themeLabel.htmlFor = customTheme.id;
    customTheme.addEventListener("change", () => {
      sendApp({ action: "set-custom-theme", value: customTheme.checked });
    });
    themeRow.append(themeLabel, customTheme);
    themeCard.append(themeRow);

    const modeCard = document.createElement("section");
    modeCard.className = "lounge-ui-card";

    const modeHead = document.createElement("div");
    modeHead.className = "lounge-ui-card-head";
    const modeTitle = document.createElement("span");
    modeTitle.className = "lounge-ui-card-title";
    modeTitle.textContent = "Color mode";
    modeHead.append(modeTitle);
    modeCard.append(modeHead);

    const modeDescription = document.createElement("p");
    modeDescription.className = "lounge-ui-card-description";
    modeDescription.textContent =
      "Choose the built-in light or dark look, or follow the system setting. A custom theme supplies its own mode.";
    modeCard.append(modeDescription);

    const modeRow = document.createElement("div");
    modeRow.className = "lounge-ui-field";
    const modeLabel = document.createElement("label");
    modeLabel.textContent = "Mode";
    const themeModeSelect = document.createElement("select");
    themeModeSelect.className = "lounge-ui-input";
    themeModeSelect.id = "lounge-theme-mode";
    modeLabel.htmlFor = themeModeSelect.id;
    for (const mode of THEME_MODES) {
      const option = document.createElement("option");
      option.value = mode.value;
      option.textContent = mode.label;
      themeModeSelect.append(option);
    }
    themeModeSelect.addEventListener("change", () => {
      if (isThemeMode(themeModeSelect.value)) {
        sendApp({ action: "set-theme-mode", value: themeModeSelect.value });
      }
    });
    modeRow.append(modeLabel, themeModeSelect);
    modeCard.append(modeRow);

    return {
      customTheme,
      modeCard,
      themeCard,
      themeModeSelect,
    };
  };

  const build = (): DialogParts => {
    const host = document.createElement("div");
    host.id = HOST_ID;

    const root = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = STYLES;

    const panel = document.createElement("section");
    panel.className = "lounge-ui-panel lounge-ui-dialog-panel lounge-ui-scope";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "false");
    panel.setAttribute("aria-label", "Settings");

    panel.addEventListener("wheel", preventBackgroundWheel, { passive: false });

    const header = document.createElement("header");
    header.className = "lounge-ui-panel-header";

    const title = document.createElement("h1");
    title.className = "lounge-ui-panel-title";
    title.textContent = "Settings";

    const close = document.createElement("button");
    close.className = "lounge-ui-close";
    close.type = "button";
    close.textContent = "×";
    close.title = "Close settings";
    close.setAttribute("aria-label", "Close settings");
    close.addEventListener("click", closeDialog);

    header.append(title, close);

    const body = document.createElement("div");
    body.className = "lounge-ui-settings-body";

    const sidebar = document.createElement("nav");
    sidebar.className = "lounge-ui-settings-sidebar";
    sidebar.setAttribute("aria-label", "Settings sections");
    sidebar.append(
      sidebarGroup("Options", [
        sidebarItem("General", "general", true, () => {
          activePluginId = undefined;
          activePane = "general";
          rebuild();
        }),
        sidebarItem("Appearance", "appearance", false, () => {
          activePluginId = undefined;
          activePane = "appearance";
          rebuild();
        }),
      ]),
      sidebarGroup("Core plugins", [
        sidebarEmpty("No core plugins installed."),
      ]),
      sidebarGroup("External plugins", [
        sidebarEmpty("No external plugins installed."),
      ])
    );

    const content = document.createElement("div");
    content.className = "lounge-ui-settings-content";

    const status = document.createElement("p");
    status.className = "lounge-ui-status";
    status.hidden = true;

    const generalView = document.createElement("section");
    generalView.className = "lounge-ui-settings-view";
    const generalHeading = document.createElement("h2");
    generalHeading.className = "lounge-ui-settings-heading";
    generalHeading.textContent = "General";
    const updates = updatesCard();
    const resume = resumeCard();
    const menu = menuCard();
    generalView.append(generalHeading, updates.card, resume.card, menu.card);

    const appearanceView = document.createElement("section");
    appearanceView.className = "lounge-ui-settings-view";
    appearanceView.hidden = true;
    const appearanceHeading = document.createElement("h2");
    appearanceHeading.className = "lounge-ui-settings-heading";
    appearanceHeading.textContent = "Appearance";
    const appearance = appearanceCards();
    appearanceView.append(
      appearanceHeading,
      appearance.themeCard,
      appearance.modeCard
    );

    const pluginViews = document.createElement("div");
    pluginViews.className = "lounge-ui-settings-view";
    pluginViews.hidden = true;

    content.append(status, generalView, appearanceView, pluginViews);
    body.append(sidebar, content);

    const backdrop = document.createElement("div");
    backdrop.className = "lounge-ui-confirm-backdrop";
    backdrop.hidden = true;

    const confirmBox = document.createElement("section");
    confirmBox.className = "lounge-ui-confirm";
    confirmBox.setAttribute("role", "alertdialog");
    confirmBox.setAttribute("aria-modal", "true");
    confirmBox.setAttribute("aria-label", "Confirm reset");

    const confirmMessage = document.createElement("p");
    confirmMessage.className = "lounge-ui-confirm-message";

    const confirmCancel = document.createElement("button");
    confirmCancel.className = "lounge-ui-button lounge-ui-button--outline";
    confirmCancel.type = "button";
    confirmCancel.textContent = "Cancel";
    confirmCancel.addEventListener("click", () => {
      closeResetConfirm(true);
    });

    const confirmReset = document.createElement("button");
    confirmReset.type = "button";
    confirmReset.className = "lounge-ui-button lounge-ui-button--destructive";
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
    confirmActions.className = "lounge-ui-confirm-actions";
    confirmActions.append(confirmCancel, confirmReset);
    confirmBox.append(confirmMessage, confirmActions);
    backdrop.append(confirmBox);

    panel.append(header, body, backdrop);
    root.append(style, panel);

    return {
      appearanceView,
      autoHideMenuBar: menu.autoHideMenuBar,
      checkForUpdates: updates.checkForUpdates,
      customTheme: appearance.customTheme,
      checkOnStart: updates.checkOnStart,
      confirm: {
        backdrop,
        cancel: confirmCancel,
        confirm: confirmReset,
        message: confirmMessage,
      },
      content,
      generalView,
      host,
      installUpdate: updates.installUpdate,
      menuCard: menu.card,
      pluginViews,
      releasesLink: updates.releasesLink,
      resumeOnStart: resume.resumeOnStart,
      root,
      sidebar,
      status,
      themeModeSelect: appearance.themeModeSelect,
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
