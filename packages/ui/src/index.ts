/**
 * The Lounge design system: shared, styled controls built on UI SDK.
 *
 * UI SDK (`@ui-sdk/core` + `@ui-sdk/web`) supplies the behavior — keyboard
 * navigation, focus, typeahead, popups, ARIA — as custom elements that render
 * unstyled. This package is the Lounge layer on top: it assembles the elements
 * into the two controls the settings dialog needs today, wires their events
 * into a small handle, and owns the CSS the host styles them with. A future
 * Lounge app (the "watch" shell) imports the same package, so its forms and
 * pickers behave — and look — like this app's.
 *
 * ## The registration split
 *
 * The factories here never import `@ui-sdk/web/combobox` at runtime: importing
 * it registers custom elements, which needs a browser. Hosts import
 * `@lounge/ui/elements` (the app's preload entry does, before anything builds a
 * control); tests and type-only consumers import this module alone, so they can
 * run against a fake DOM on Node. The type-level import below is erased.
 *
 * ## The DOM the factories use
 *
 * `createElement`, `append`, `className`, `textContent`, `setAttribute`,
 * `dataset`, `id`, `addEventListener`, and the `hidden`/`disabled`/`value`
 * properties — deliberately the same small surface the settings dialog's test
 * fake models, so the factories are exercised end-to-end by that suite without
 * a browser and without jsdom.
 */
// Type-only: applies the `HTMLElementTagNameMap` augmentations (so
// `createElement("ui-combobox")` is typed) without registering anything.
import type {
  ButtonEvents,
  ComboboxEvents,
  InputEvents,
  SelectEvents,
  UiButtonElement,
  UiComboboxElement,
  UiInputGroupElement,
  UiSelectElement,
} from "@ui-sdk/web";

/** Re-exported so hosts type the controls without depending on ui-sdk. */
export type {
  UiButtonElement,
  UiComboboxElement,
  UiInputElement,
  UiSelectElement,
} from "@ui-sdk/web";

/** One choice a select offers, as the descriptor carries it. */
export interface LoungeOption {
  readonly label: string;
  /** Extra search terms that match without appearing in the label. */
  readonly keywords?: readonly string[];
  readonly value: string;
}

/** The pieces both controls hand back to their host. */
export interface LoungeSelectHandleBase {
  /** The `ui-combobox` root: the element the host lays out and disables. */
  readonly root: UiComboboxElement;
  /** The inner search input: the label target and where focus lands. */
  readonly input: HTMLInputElement;
  /** Replaces the offered choices (they may change while open). */
  readonly setOptions: (options: readonly LoungeOption[]) => void;
  /** Disables the whole control (no focus, no changes, nothing submitted). */
  readonly setDisabled: (disabled: boolean) => void;
}

/** A single-choice picker with type-to-search. */
export interface LoungeSearchSelectHandle extends LoungeSelectHandleBase {
  /** The selected value, or `null` when nothing is selected. */
  readonly getValue: () => string | null;
  /** Selects a value programmatically; fires no change event. */
  readonly setValue: (value: string | null) => void;
  /** Listens for a user change; returns the usual unsubscribe. */
  readonly onValue: (handler: (value: string | null) => void) => () => void;
}

/** A many-choice picker with type-to-search and removable chips. */
export interface LoungeMultiSearchSelectHandle extends LoungeSelectHandleBase {
  /** The picked values, in pick order. */
  readonly getValue: () => readonly string[];
  /** Replaces the picked set programmatically; fires no change event. */
  readonly setValue: (value: readonly string[]) => void;
  /** Listens for a user change; returns the usual unsubscribe. */
  readonly onValue: (handler: (value: readonly string[]) => void) => () => void;
}

/** Options both search-select factories take. */
export interface LoungeSelectOptions {
  /** Names the trigger's open affordance for screen readers. */
  readonly ariaLabel: string;
  /** The search input's placeholder while nothing is selected. */
  readonly placeholder?: string;
}

/** A single-choice picker that does not need type-to-search. */
export interface LoungeSelectHandle {
  readonly root: UiSelectElement;
  readonly trigger: HTMLButtonElement;
  readonly getValue: () => string | null;
  readonly setDisabled: (disabled: boolean) => void;
  readonly setOptions: (options: readonly LoungeOption[]) => void;
  readonly setValue: (value: string | null) => void;
  readonly onValue: (handler: (value: string | null) => void) => () => void;
}

/** Options a text/search input takes. */
export interface LoungeInputOptions {
  readonly ariaLabel: string;
  readonly placeholder?: string;
  /** When present, adds the design system's clear button with this label. */
  readonly clearLabel?: string;
  readonly type?: "search" | "text";
}

/** A native input wrapped in the design system's input group. */
export interface LoungeInputHandle {
  readonly root: UiInputGroupElement;
  readonly input: HTMLInputElement;
  readonly getValue: () => string;
  readonly setDisabled: (disabled: boolean) => void;
  readonly setValue: (value: string) => void;
  readonly onValue: (handler: (value: string) => void) => () => void;
}

export interface LoungeButtonOptions {
  readonly label?: string;
  readonly ariaLabel?: string;
}

export interface LoungeButtonHandle {
  readonly root: UiButtonElement;
  readonly button: HTMLButtonElement;
  readonly setDisabled: (disabled: boolean) => void;
  readonly onAction: (
    handler: (event: ButtonEvents["action"]) => void
  ) => () => void;
}

/** The text the popup's "no matches" row shows. */
export const EMPTY_TEXT = "No matches";

/** The chevron on the trigger button, drawn as text so no icon font is needed. */
export const CHEVRON = "▾";

/** The × on a chip's remove button. */
const CHIP_REMOVE = "×";

/**
 * Builds the shared skeleton: root, a search row (input + trigger), and the
 * popup content with its empty row.
 *
 * `multiple` shapes the row: a multiple control wraps its input in
 * `<ui-combobox-chips>` — that is what makes the element render the picked
 * values as chips — while a single one wraps it in `<ui-combobox-input>`.
 */
export const buildSkeleton = (
  document: Document,
  options: LoungeSelectOptions,
  multiple: boolean
): { root: UiComboboxElement; input: HTMLInputElement } => {
  const root = document.createElement("ui-combobox");
  root.setAttribute("auto-highlight", "always");

  const row = document.createElement("div");
  row.className = "lounge-ui-row";

  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = options.placeholder ?? "";
  input.setAttribute("aria-label", options.ariaLabel);

  // The input part is what binds the native input's events to the primitive.
  // In the multiple case the docs' composition nests it INSIDE the chips
  // container — `chips > input-part > input` — never the bare input.
  const inputPart = document.createElement("ui-combobox-input");
  inputPart.append(input);
  const holder = multiple
    ? document.createElement("ui-combobox-chips")
    : inputPart;
  if (multiple) {
    holder.append(inputPart);
  }

  const trigger = document.createElement("ui-combobox-trigger");
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", options.ariaLabel);
  button.textContent = CHEVRON;
  trigger.append(button);

  row.append(holder, trigger);

  // A control scrolled out of its host's view anchors its popup at the
  // anchor's viewport position — a popup at the window's far edge. Scrolling
  // the field into view (no-op when already visible) keeps the popup where
  // the user is looking. The event fires on the root (these events do not
  // bubble) while the scroll target is the INPUT: the root renders
  // display:contents and has no box to scroll to.
  root.addEventListener("openchange", (event) => {
    const { detail } = event as CustomEvent<{ value: boolean }>;
    if (detail !== undefined && detail.value) {
      input.scrollIntoView({ block: "nearest" });
    }
  });

  const content = document.createElement("ui-combobox-content");
  content.setAttribute("hidden", "");

  const empty = document.createElement("ui-combobox-empty");
  empty.textContent = EMPTY_TEXT;

  const list = document.createElement("ui-combobox-list");

  content.append(empty, list);
  root.append(row, content);

  return { root, input };
};

/**
 * The `<template>` the element copies when it renders choices from `items`.
 *
 * Data-rendered parts start bare; this one marks the matched text and carries
 * the check indicator, and — for the chips variant — the removable chip. One
 * template per control covers every part it renders.
 */
export const buildTemplate = (
  document: Document,
  withChips: boolean
): HTMLTemplateElement => {
  const template = document.createElement("template");

  const item = document.createElement("ui-combobox-item");
  const itemText = document.createElement("ui-combobox-item-text");
  const indicator = document.createElement("ui-combobox-item-indicator");
  item.append(itemText, indicator);
  template.append(item);

  if (withChips) {
    const chip = document.createElement("ui-combobox-chip");
    const chipRemove = document.createElement("ui-combobox-chip-remove");
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.textContent = CHIP_REMOVE;
    chipRemove.append(removeButton);
    chip.append(chipRemove);
    template.append(chip);
  }

  return template;
};

export const asListData = (
  options: readonly LoungeOption[]
): { keywords?: string[]; label: string; value: string }[] =>
  options.map((option) => ({
    ...(option.keywords === undefined
      ? {}
      : { keywords: [...option.keywords] }),
    label: option.label,
    value: option.value,
  }));

/**
 * Builds a single-choice picker.
 *
 * The returned handle writes through the element's properties (`items`,
 * `value`, `disabled`) — writes fire no event, so a host that prefills the
 * control never hears its own write — and listens to `valuechange` for the
 * user's changes.
 *
 * The element must already be registered: the host imports
 * `@lounge/ui/elements` before creating any control.
 */
/**
 * The one place the element's untyped value is decoded.
 *
 * `<ui-combobox>` types its `value` and its `valuechange` detail as `unknown`
 * (the element is generic over the item type), so the string or string-array
 * this package deals in is narrowed once here, with type guards, instead of
 * being cast at every use.
 */
export const isStringValue = (value: unknown): value is string =>
  typeof value === "string" && value !== "";

export const isStringValueList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => isStringValue(entry));

export const createSearchSelect = (
  document: Document,
  options: LoungeSelectOptions
): LoungeSearchSelectHandle => {
  const { root, input } = buildSkeleton(document, options, false);
  root.append(buildTemplate(document, false));

  return {
    getValue: () => (isStringValue(root.value) ? root.value : null),
    input,
    onValue: (handler) => {
      const listener = (event: ComboboxEvents["valuechange"]): void => {
        handler(isStringValue(event.detail.value) ? event.detail.value : null);
      };
      root.addEventListener("valuechange", listener);
      return () => {
        root.removeEventListener("valuechange", listener);
      };
    },
    root,
    setDisabled: (disabled) => {
      root.disabled = disabled;
    },
    setOptions: (choices) => {
      root.items = asListData(choices);
    },
    setValue: (value) => {
      root.value = value;
    },
  };
};

/**
 * Builds a many-choice picker: chips for the picked values, a searchable list
 * for the rest.
 *
 * `multiple` is an attribute on the root — the one thing the skeleton cannot
 * share, because it decides whether `value` is one value or an array. An empty
 * array is a real value: clearing every chip is a choice, not a no-op.
 */
export const createMultiSearchSelect = (
  document: Document,
  options: LoungeSelectOptions
): LoungeMultiSearchSelectHandle => {
  const { root, input } = buildSkeleton(document, options, true);
  root.setAttribute("multiple", "");
  root.append(buildTemplate(document, true));

  const readValue = (): readonly string[] =>
    isStringValueList(root.value) ? root.value : [];

  return {
    getValue: readValue,
    input,
    onValue: (handler) => {
      const listener = (event: ComboboxEvents["valuechange"]): void => {
        handler(
          isStringValueList(event.detail.value) ? event.detail.value : []
        );
      };
      root.addEventListener("valuechange", listener);
      return () => {
        root.removeEventListener("valuechange", listener);
      };
    },
    root,
    setDisabled: (disabled) => {
      root.disabled = disabled;
    },
    setOptions: (choices) => {
      root.items = asListData(choices);
    },
    setValue: (value) => {
      root.value = [...value];
    },
  };
};

/** Builds a non-searchable single-choice select from the design system. */
export const createSelect = (
  document: Document,
  options: LoungeSelectOptions
): LoungeSelectHandle => {
  const root = document.createElement("ui-select");
  if (options.placeholder !== undefined) {
    root.setAttribute("placeholder", options.placeholder);
  }

  const trigger = document.createElement("ui-select-trigger");
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", options.ariaLabel);
  const valueEl = document.createElement("ui-select-value");
  const chevron = document.createElement("span");
  chevron.className = "lounge-ui-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = CHEVRON;
  button.append(valueEl, chevron);
  trigger.append(button);

  const content = document.createElement("ui-select-content");
  root.append(trigger, content);

  return {
    getValue: () => (isStringValue(root.value) ? root.value : null),
    onValue: (handler) => {
      const listener = (event: SelectEvents["valuechange"]): void => {
        handler(isStringValue(event.detail.value) ? event.detail.value : null);
      };
      root.addEventListener("valuechange", listener);
      return () => {
        root.removeEventListener("valuechange", listener);
      };
    },
    root,
    setDisabled: (disabled) => {
      root.disabled = disabled;
    },
    setOptions: (choices) => {
      root.items = asListData(choices);
      content.replaceChildren(
        ...choices.map((option) => {
          const item = document.createElement("ui-select-item");
          item.setAttribute("value", option.value);
          const text = document.createElement("ui-select-item-text");
          text.textContent = option.label;
          const indicator = document.createElement("ui-select-item-indicator");
          item.append(text, indicator);
          return item;
        })
      );
    },
    setValue: (value) => {
      root.value = value;
    },
    trigger: button,
  };
};

/** Builds a text/search input using the design system's input group. */
export const createInput = (
  document: Document,
  options: LoungeInputOptions
): LoungeInputHandle => {
  const root = document.createElement("ui-input-group");
  const field = document.createElement("ui-input");
  const input = document.createElement("input");
  input.type = options.type ?? "text";
  input.placeholder = options.placeholder ?? "";
  input.setAttribute("aria-label", options.ariaLabel);
  field.append(input);
  root.append(field);

  if (options.clearLabel !== undefined) {
    const clear = document.createElement("ui-input-clear");
    const clearButton = document.createElement("button");
    clearButton.type = "button";
    clearButton.setAttribute("aria-label", options.clearLabel);
    clearButton.textContent = "×";
    clear.append(clearButton);
    root.append(clear);
  }

  return {
    getValue: () => field.value,
    input,
    onValue: (handler) => {
      const listener = (event: InputEvents["valuechange"]): void => {
        handler(event.detail.value);
      };
      field.addEventListener("valuechange", listener);
      return () => {
        field.removeEventListener("valuechange", listener);
      };
    },
    root,
    setDisabled: (disabled) => {
      if (disabled) {
        field.setAttribute("disabled", "");
        input.disabled = true;
      } else {
        field.removeAttribute("disabled");
        input.disabled = false;
      }
    },
    setValue: (value) => {
      field.value = value;
    },
  };
};

/** Builds a button wrapped by the design system's Button behavior. */
export const createButton = (
  document: Document,
  options: LoungeButtonOptions = {}
): LoungeButtonHandle => {
  const root = document.createElement("ui-button");
  const button = document.createElement("button");
  button.type = "button";
  if (options.label !== undefined) {
    button.textContent = options.label;
  }
  if (options.ariaLabel !== undefined) {
    button.setAttribute("aria-label", options.ariaLabel);
  }
  root.append(button);

  return {
    button,
    onAction: (handler) => {
      const listener = (event: ButtonEvents["action"]): void => {
        handler(event);
      };
      root.addEventListener("action", listener);
      return () => {
        root.removeEventListener("action", listener);
      };
    },
    root,
    setDisabled: (disabled) => {
      root.disabled = disabled;
    },
  };
};

/**
 * The CSS for the controls, applied inside the host's shadow root or page
 * stylesheet (the elements are light DOM, so host rules reach them).
 *
 * Tokens come first so a future app can re-skin by overriding five custom
 * properties on its own root.
 */
export const LOUNGE_UI_STYLES = `
  ui-combobox, ui-select, ui-input, ui-button {
    --lounge-ui-surface: #0d0d11;
    --lounge-ui-border: #26262e;
    --lounge-ui-border-focus: #7ad3c3;
    --lounge-ui-text: #e7e7ea;
    --lounge-ui-text-dim: #8b8b95;
    --lounge-ui-accent: #7ad3c3;
  }

  .lounge-ui-row {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 200px;
  }

  .lounge-ui-row [data-slot="combobox-chips"] {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
  }

  .lounge-ui-row ui-combobox-input input,
  ui-input-group ui-input input {
    width: 100%;
    min-width: 0;
    background: var(--lounge-ui-surface, #0d0d11);
    border: 1px solid var(--lounge-ui-border, #26262e);
    border-radius: 5px;
    color: var(--lounge-ui-text, #e7e7ea);
    font: inherit;
    padding: 3px 6px;
  }

  .lounge-ui-row ui-combobox-input input:focus,
  ui-input-group ui-input input:focus {
    border-color: var(--lounge-ui-border-focus, #7ad3c3);
    outline: none;
  }

  .lounge-ui-row ui-combobox-trigger button {
    background: none;
    border: 0;
    color: var(--lounge-ui-text-dim, #8b8b95);
    cursor: pointer;
    font: inherit;
    padding: 2px;
  }

  .lounge-ui-row ui-combobox-trigger button:hover {
    color: var(--lounge-ui-text, #e7e7ea);
  }

  ui-input-group {
    align-items: center;
    background: var(--lounge-ui-surface, #0d0d11);
    border: 1px solid var(--lounge-ui-border, #26262e);
    border-radius: 6px;
    display: inline-flex;
    gap: 2px;
    min-width: 0;
  }

  ui-input-group:focus-within {
    border-color: var(--lounge-ui-border-focus, #7ad3c3);
  }

  ui-input-group ui-input {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
  }

  ui-input-group ui-input input {
    background: transparent;
    border: 0;
    border-radius: 6px;
    padding: 5px 8px;
  }

  ui-input-group ui-input input::placeholder {
    color: var(--lounge-ui-text-dim, #8b8b95);
  }

  ui-input-clear {
    display: inline-flex;
    flex: 0 0 auto;
  }

  ui-input-clear button {
    background: none;
    border: 0;
    color: var(--lounge-ui-text-dim, #8b8b95);
    cursor: pointer;
    font: inherit;
    line-height: 1;
    padding: 3px 7px;
  }

  ui-input-clear button:not([data-filled]) {
    display: none;
  }

  ui-input-clear button:hover,
  ui-input-clear button:focus-visible {
    color: var(--lounge-ui-text, #e7e7ea);
    outline: none;
  }

  ui-select {
    display: inline-block;
    min-width: 0;
  }

  ui-select-trigger {
    display: block;
  }

  ui-select-trigger button {
    align-items: center;
    background: var(--lounge-ui-surface, #0d0d11);
    border: 1px solid var(--lounge-ui-border, #26262e);
    border-radius: 6px;
    color: var(--lounge-ui-text, #e7e7ea);
    cursor: pointer;
    display: inline-flex;
    font: inherit;
    gap: 8px;
    justify-content: space-between;
    min-width: 0;
    padding: 5px 9px;
    width: 100%;
  }

  ui-select-trigger button:hover,
  ui-select-trigger button:focus-visible {
    border-color: var(--lounge-ui-border-focus, #7ad3c3);
    outline: none;
  }

  ui-select-trigger button[data-disabled],
  ui-button button[data-disabled] {
    cursor: default;
    opacity: 0.6;
  }

  .lounge-ui-chevron {
    color: var(--lounge-ui-text-dim, #8b8b95);
    flex: 0 0 auto;
    font-size: 11px;
  }

  ui-button {
    display: contents;
  }

  ui-button button {
    background: #22222b;
    border: 1px solid var(--lounge-ui-border, #26262e);
    border-radius: 6px;
    color: var(--lounge-ui-text, #e7e7ea);
    cursor: pointer;
    font: inherit;
    padding: 4px 12px;
  }

  ui-button button:hover,
  ui-button button:focus-visible {
    border-color: var(--lounge-ui-border-focus, #7ad3c3);
    outline: none;
  }

  ui-button button[data-pending] {
    cursor: progress;
  }

  [data-slot="combobox-content"],
  [data-slot="select-content"] {
    background: var(--lounge-ui-surface, #0d0d11);
    border: 1px solid var(--lounge-ui-border, #26262e);
    border-radius: 6px;
    box-shadow: 0 8px 24px rgb(0 0 0 / 50%);
    color: var(--lounge-ui-text, #e7e7ea);
    font: 12px/1.5 ui-sans-serif, system-ui, sans-serif;
    /* The available-height custom property is registered non-inheriting and
     * can be present-but-invalid; the second declaration wins when it holds a
     * length and falls back to this cap when it does not resolve. */
    max-height: 400px;
    max-height: min(400px, var(--available-height, 400px));
    overflow-y: auto;
    padding: 4px;
    scrollbar-width: thin;
    z-index: 1000;
  }

  [data-slot="combobox-empty"],
  [data-slot="combobox-item"],
  [data-slot="select-empty"],
  [data-slot="select-item"] {
    border-radius: 4px;
    cursor: default;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px;
  }

  [data-slot="combobox-item"][data-highlighted],
  [data-slot="select-item"][data-highlighted] {
    background: rgb(255 255 255 / 8%);
  }

  [data-slot="combobox-item"][data-selected],
  [data-slot="select-item"][data-selected] {
    color: var(--lounge-ui-accent, #7ad3c3);
  }

  [data-slot="combobox-item"][data-disabled],
  [data-slot="select-item"][data-disabled] {
    color: var(--lounge-ui-text-dim, #8b8b95);
  }

  [data-slot="combobox-item"] mark {
    background: none;
    color: var(--lounge-ui-accent, #7ad3c3);
    font-weight: 600;
  }

  [data-slot="combobox-item-indicator"],
  [data-slot="select-item-indicator"],
  ui-select-item-indicator {
    margin-left: auto;
  }

  [data-slot="combobox-item-indicator"]::before,
  [data-slot="select-item-indicator"]::before,
  ui-select-item-indicator::before {
    content: "✓";
  }

  [data-slot="combobox-item"]:not([data-selected])
    [data-slot="combobox-item-indicator"],
  [data-slot="select-item"]:not([data-selected])
    [data-slot="select-item-indicator"],
  ui-select-item:not([data-selected]) ui-select-item-indicator {
    visibility: hidden;
  }

  [data-slot="combobox-chip"] {
    align-items: center;
    background: rgb(255 255 255 / 8%);
    border: 1px solid var(--lounge-ui-border, #26262e);
    border-radius: 999px;
    display: inline-flex;
    font-size: 11px;
    gap: 3px;
    padding: 1px 4px 1px 8px;
  }

  [data-slot="combobox-chip-remove"] button {
    background: none;
    border: 0;
    color: var(--lounge-ui-text-dim, #8b8b95);
    cursor: pointer;
    font: inherit;
    padding: 0 2px;
  }

  [data-slot="combobox-chip-remove"] button:hover {
    color: var(--lounge-ui-text, #e7e7ea);
  }
`;

/** What a host installs on `globalThis.loungeUi` for serialised page UI. */
export interface LoungePageRuntime {
  readonly createButton: typeof createButton;
  readonly createInput: typeof createInput;
  readonly createMultiSearchSelect: typeof createMultiSearchSelect;
  readonly createSearchSelect: typeof createSearchSelect;
  readonly createSelect: typeof createSelect;
  readonly styles: string;
}
