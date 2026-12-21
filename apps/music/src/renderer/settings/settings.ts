/**
 * Settings window renderer — a plain local page, no framework.
 *
 * It reads the same `window.lounge` bridge every window gets and renders the
 * `plugin-state` snapshot main pushes: one card per registered plugin, a
 * enable/disable toggle, and one control per settings field. Every interaction is
 * a `settings-command`; nothing here validates config values, because the
 * plugin's own schema is the only validator and main applies it.
 *
 * The descriptor says what a control is; the entry's `values` and `defaults`
 * say what it holds, so a control starts on stored ?? schema default instead of
 * empty and a write sends what the control reads. Re-rendering is
 * signature-guarded: an identical snapshot changes nothing on screen, a rebuild
 * reuses the control the user is typing in and restores focus to it, so a toggle
 * never interrupts typing in another card.
 *
 * `default-src 'none'; script-src 'self' file:` — the page never loads anything
 * off-disk.
 */

import type {
  PluginState,
  PluginStateEntry,
  SettingsCommand,
  SettingsField,
  UpdateCommand,
  UpdateState,
} from "@lounge/ipc";
import type { JsonValue } from "@lounge/store";

import type { LoungeMusicApi } from "../../shared/api";
import { effectiveFieldValue, failedToStartLabel } from "./card";
import { toggleOutcome } from "./enabling";
import type { ToggleOutcome } from "./enabling";

/** How long a text/number edit waits before it is sent. */
const DEBOUNCE_MS = 250;

const api: LoungeMusicApi | undefined = window.lounge;

const byId = (id: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(`#${id}`);
  if (!element) {
    throw new Error(`settings element #${id} is missing`);
  }
  return element;
};

const statusLine = byId("status");
const list = byId("plugins");
const appList = byId("app");

/** Focus marker per control, so a rebuild can put the caret back. */
const focusId = (pluginId: string, key?: string): string =>
  key === undefined ? `${pluginId}::toggle` : `${pluginId}::${key}`;

const markFocus = <T extends HTMLElement>(
  element: T,
  pluginId: string,
  key?: string
): T => {
  element.dataset.focusId = focusId(pluginId, key);
  return element;
};

const showStatus = (message: string, failed = false): void => {
  statusLine.textContent = message;
  statusLine.classList.toggle("error", failed);
};

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Capability plugins whose first click has been spent arming the second one.
 *
 * Renderer-local and dropped the moment the command goes out: nothing here is
 * persisted, so every enable of an injecting plugin costs the same two clicks.
 */
const armed = new Set<string>();

const toggleButtonLabel = (entry: PluginStateEntry): string => {
  if (entry.enabled) {
    return "Enabled";
  }
  return armed.has(entry.id) ? "Confirm enable" : "Disabled";
};

const toggleClassName = (
  entry: PluginStateEntry,
  outcome: ToggleOutcome
): string => {
  if (entry.enabled) {
    return "toggle on";
  }
  return outcome === "arm" ? "toggle armed" : "toggle";
};

const toggleButtonTitle = (entry: PluginStateEntry): string => {
  if (entry.enabled) {
    return "Disable plugin";
  }
  return armed.has(entry.id)
    ? "This plugin injects into the page — click again to enable it"
    : "Enable plugin";
};

// --- sending -------------------------------------------------------------

const sendCommand = async (command: SettingsCommand): Promise<void> => {
  if (api === undefined) {
    return;
  }
  try {
    await api.invoke("settings-command", command);
  } catch (error: unknown) {
    // Main is the only authority on a write; a refusal is reported, never
    // swallowed, and the snapshot that follows re-states the truth.
    showStatus(`${command.action} rejected: ${describeError(error)}`, true);
  }
};

const sendConfig = (
  pluginId: string,
  path: string,
  value: SettingsCommand["value"]
): void => {
  void sendCommand({ action: "set-config", path, pluginId, value });
};

const sendResetConfig = (pluginId: string): void => {
  showStatus(`resetting ${pluginId}…`);
  void sendCommand({ action: "reset-config", pluginId });
};

const sendEnabled = (
  pluginId: string,
  enabled: boolean,
  confirmedWarning: boolean
): void => {
  showStatus(enabled ? `disabling ${pluginId}…` : `enabling ${pluginId}…`);

  if (enabled) {
    void sendCommand({ action: "disable", pluginId });
    return;
  }

  // Main refuses an injecting plugin's enable without this flag, so it goes out
  // only when a click really confirmed the warning; a plain plugin says nothing.
  void sendCommand(
    confirmedWarning
      ? { action: "enable", confirmedWarning: true, pluginId }
      : { action: "enable", pluginId }
  );
};

/** Sends one update action; a refusal is reported, never swallowed. */
const sendUpdateCommand = async (command: UpdateCommand): Promise<void> => {
  if (api === undefined) {
    return;
  }
  try {
    await api.invoke("update-command", command);
  } catch (error: unknown) {
    showStatus(`${command.action} rejected: ${describeError(error)}`, true);
  }
};

/** Live controls, keyed by focus id: a rebuild reuses them instead of recreating. */
const controls = new Map<string, FieldControl>();

/** One pending timer per control, keyed by its focus id. */
const timers = new Map<string, ReturnType<typeof setTimeout>>();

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

// --- fields --------------------------------------------------------------

const readNumber = (input: HTMLInputElement): number | undefined => {
  const value = input.valueAsNumber;
  return Number.isFinite(value) ? value : undefined;
};

/**
 * A number as the field's step is written: "0.001" keeps three decimals.
 *
 * `String(value)` is already the shortest round trip for an ordinary step, so a
 * step written without fractional digits (or in exponent form) has no grid to
 * round to and is left alone; the rest are rounded to the step's own precision,
 * which trims the `0.30000000000000004` a step grid produces down to "0.3".
 */
const formatNumber = (value: number, step: number | undefined): string => {
  const [, fraction = ""] = String(step).split(".");
  if (step === undefined || fraction === "") {
    return String(value);
  }
  return value.toFixed(fraction.length).replace(/\.?0+$/u, "");
};

/**
 * The value a control can show, decoded once here rather than at every branch:
 * a stored value that is not the type its field declares is simply not shown.
 */
const asNumber = (value: JsonValue): number | undefined =>
  typeof value === "number" ? value : undefined;

const asBoolean = (value: JsonValue): boolean | undefined =>
  typeof value === "boolean" ? value : undefined;

const asString = (value: JsonValue): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  // `synced-lyrics` stores `knownLanguages` as a string array behind a scalar
  // string field (the plugin's schema splits the comma-separated input), so
  // display it the way the user would type it instead of hiding the value.
  if (
    Array.isArray(value) &&
    value.every((entry): entry is string => typeof entry === "string")
  ) {
    return value.join(", ");
  }
  return undefined;
};

/** A rendered control: the four field types map onto two input shapes. */
type FieldControl = HTMLInputElement | HTMLSelectElement;

/**
 * Writes a stored value into an existing control.
 *
 * Skipped while the user is editing that control: the push that follows their
 * own debounced write carries the value they just sent, and replacing the field
 * mid-keystroke would stomp the rest of what they are typing.
 */
const prefill = (
  control: FieldControl,
  entry: PluginStateEntry,
  field: SettingsField
): void => {
  if (control === document.activeElement) {
    return;
  }

  const stored = effectiveFieldValue(entry, field.key);
  if (stored === undefined || stored === null) {
    return;
  }

  if (field.type === "select") {
    if (!(control instanceof HTMLSelectElement)) {
      return;
    }
    // A stored value the descriptor no longer offers falls back to its first
    // option rather than to the placeholder, so the control never hides a
    // config the plugin still holds.
    const chosen = asString(stored);
    const match = field.options.find((option) => option.value === chosen);
    control.value = match?.value ?? field.options[0]?.value ?? "";
    return;
  }

  if (!(control instanceof HTMLInputElement)) {
    return;
  }

  if (field.type === "boolean") {
    const checked = asBoolean(stored);
    if (checked !== undefined) {
      control.checked = checked;
    }
    return;
  }

  if (field.type === "number") {
    const number = asNumber(stored);
    if (number !== undefined) {
      control.value = formatNumber(number, field.step);
    }
    return;
  }

  const text = asString(stored);
  if (text !== undefined) {
    control.value = text;
  }
};

const numberInput = (
  entry: PluginStateEntry,
  field: SettingsField
): HTMLInputElement => {
  const input = markFocus(document.createElement("input"), entry.id, field.key);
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
  return input;
};

const textInput = (
  entry: PluginStateEntry,
  field: SettingsField
): HTMLInputElement => {
  const input = markFocus(document.createElement("input"), entry.id, field.key);
  input.type = "text";
  input.addEventListener("input", () => {
    debounce(input.dataset.focusId ?? field.key, () => {
      sendConfig(entry.id, field.key, input.value);
    });
  });
  return input;
};

const checkboxInput = (
  entry: PluginStateEntry,
  field: SettingsField
): HTMLInputElement => {
  const input = markFocus(document.createElement("input"), entry.id, field.key);
  input.type = "checkbox";
  input.addEventListener("change", () => {
    sendConfig(entry.id, field.key, input.checked);
  });
  return input;
};

const selectInput = (
  entry: PluginStateEntry,
  field: SettingsField
): HTMLSelectElement => {
  const select = markFocus(
    document.createElement("select"),
    entry.id,
    field.key
  );

  // A placeholder first: nothing is selected until the user picks, so opening
  // the window never writes a value the user did not choose.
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
  return select;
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

  control.disabled = !entry.enabled;
  prefill(control, entry, field);
  return control;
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
      return selectInput(entry, field);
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
  control.id = id;
  label.htmlFor = id;

  row.append(label, control);
  return row;
};

// --- cards ---------------------------------------------------------------

const toggle = (entry: PluginStateEntry): HTMLElement => {
  const button = markFocus(document.createElement("button"), entry.id);
  const outcome = toggleOutcome(entry, armed.has(entry.id));
  button.className = toggleClassName(entry, outcome);
  button.type = "button";
  button.textContent = toggleButtonLabel(entry);
  button.title = toggleButtonTitle(entry);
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
  return button;
};

const resetButton = (entry: PluginStateEntry): HTMLElement => {
  const button = document.createElement("button");
  button.className = "reset";
  button.type = "button";
  button.textContent = "Reset to defaults";
  button.title = "Reset this plugin's settings to their schema defaults";
  button.addEventListener("click", () => {
    sendResetConfig(entry.id);
  });
  return button;
};

const card = (entry: PluginStateEntry): HTMLElement => {
  const container = document.createElement("section");
  container.className = entry.enabled ? "plugin" : "plugin off";

  const head = document.createElement("div");
  head.className = "head";

  const name = document.createElement("span");
  name.className = "name";
  name.textContent = entry.name;
  head.append(name, toggle(entry));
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

  if (entry.warning !== undefined) {
    // The badge and the warning are one element: a marker without the reason,
    // or a reason buried in the description, would either nag or get skimmed.
    const warning = document.createElement("p");
    warning.className = "warning";
    warning.textContent = entry.warning;
    container.append(warning);
  }

  const fields = entry.settings?.fields ?? [];
  if (fields.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No editable settings.";
    container.append(empty, resetButton(entry));
    return container;
  }

  const body = document.createElement("div");
  body.className = "fields";
  for (const field of fields) {
    body.append(fieldRow(entry, field));
  }
  container.append(body, resetButton(entry));

  return container;
};

// --- rendering -----------------------------------------------------------

let plugins: readonly PluginStateEntry[] = [];
let rendered = "";

const focusedId = (): string | undefined => {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active.dataset.focusId : undefined;
};

/**
 * Rebuilds the list, keeping the caret where it was.
 *
 * Restoring by focus id instead of diffing nodes keeps this small; skipping an
 * identical snapshot entirely is what makes it non-janky, because a push caused
 * by something else can never interrupt typing.
 */
const rebuild = (): void => {
  const previous = focusedId();
  const scroll = window.scrollY;

  list.replaceChildren(...plugins.map((entry) => card(entry)));

  if (previous !== undefined) {
    list
      .querySelector<HTMLElement>(`[data-focus-id="${CSS.escape(previous)}"]`)
      ?.focus();
  }

  window.scrollTo({ top: scroll });
  showStatus(
    `${plugins.length} plugins · ${plugins.filter((entry) => entry.enabled).length} enabled`
  );
};

const render = (state: PluginState): void => {
  const { plugins: next } = state;
  plugins = next;

  if (plugins.length === 0) {
    list.replaceChildren();
    rendered = "empty";
    showStatus("no plugins registered");
    return;
  }

  const signature = JSON.stringify(plugins);
  if (signature === rendered) {
    return;
  }
  rendered = signature;
  rebuild();
};

// --- app section ---------------------------------------------------------

/**
 * The updates card's controls.
 *
 * Built once and updated in place, unlike the plugin cards: there is exactly one
 * app setting here, and rebuilding it would only be a way to lose the checkbox
 * the user is clicking.
 */
let checkOnStartBox: HTMLInputElement | undefined;
let updateReadyLine: HTMLParagraphElement | undefined;

const updatesCard = (): HTMLElement => {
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
    "Checks GitHub Releases for a new version, downloads it in the background and installs it when the app quits. AppImage installs only.";
  container.append(description);

  const row = document.createElement("div");
  row.className = "field";
  const label = document.createElement("label");
  label.textContent = "Check for updates on start";
  const box = document.createElement("input");
  box.id = "check-on-start";
  box.type = "checkbox";
  label.htmlFor = box.id;
  box.addEventListener("change", () => {
    void sendUpdateCommand({
      action: "set-check-on-start",
      value: box.checked,
    });
  });
  row.append(label, box);
  container.append(row);

  const ready = document.createElement("p");
  ready.className = "ready";
  ready.hidden = true;
  container.append(ready);

  checkOnStartBox = box;
  updateReadyLine = ready;
  return container;
};

/**
 * Applies the pushed update state to the card.
 *
 * The checkbox is skipped while it holds focus, for the same reason a plugin
 * field is: the push that follows the user's own click carries the value they
 * sent, and re-applying it mid-interaction would only fight the control.
 */
const renderUpdates = (state: UpdateState): void => {
  const box = checkOnStartBox;
  if (box !== undefined && document.activeElement !== box) {
    box.checked = state.checkOnStart;
  }

  const line = updateReadyLine;
  if (line === undefined) {
    return;
  }
  const version = state.ready?.version;
  line.hidden = version === undefined;
  line.textContent =
    version === undefined
      ? ""
      : `Version ${version} is downloaded and installs when the app quits.`;
};

const start = (): void => {
  if (api === undefined) {
    showStatus("preload bridge unavailable", true);
    return;
  }

  appList.replaceChildren(updatesCard());

  try {
    api.subscribe(
      "update-state",
      (state) => {
        renderUpdates(state);
      },
      (failure) => {
        showStatus(`update state rejected: ${failure.code}`, true);
      }
    );
  } catch (error: unknown) {
    showStatus(`subscribe failed: ${describeError(error)}`, true);
  }

  try {
    api.subscribe(
      "plugin-state",
      (state) => {
        render(state);
      },
      (failure) => {
        showStatus(`plugin state rejected: ${failure.code}`, true);
      }
    );
  } catch (error: unknown) {
    showStatus(`subscribe failed: ${describeError(error)}`, true);
  }
};

start();
