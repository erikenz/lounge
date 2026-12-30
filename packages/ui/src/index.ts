/**
 * The Lounge design system: shared, styled controls built on UI SDK.
 *
 * Styles come from `src/styles.css` (shadcn theme + recipes compiled by
 * Tailwind to the injected `LOUNGE_UI_STYLES` string); see
 * `docs/agents/design-system.md`.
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

export { LOUNGE_UI_STYLES } from "./generated-styles";
export { installLoungeUiStyles } from "./install-styles";
export { applyThemeState, DEFAULT_THEME_STATE } from "./theme";
export type { LoungeThemeState, ThemeMode, ThemeSource } from "./theme";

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

/** Button visual variants, mirroring shadcn's Button component. */
export type LoungeButtonVariant =
  | "default"
  | "destructive"
  | "ghost"
  | "link"
  | "outline"
  | "secondary";

/** Button sizes, mirroring shadcn's Button component. */
export type LoungeButtonSize =
  | "default"
  | "icon"
  | "icon-lg"
  | "icon-sm"
  | "lg"
  | "sm"
  | "xs";

export interface LoungeButtonOptions {
  readonly label?: string;
  readonly ariaLabel?: string;
  readonly variant?: LoungeButtonVariant;
  readonly size?: LoungeButtonSize;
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
  const variant = options.variant ?? "default";
  const size = options.size ?? "default";
  button.className =
    size === "default"
      ? `lounge-ui-button lounge-ui-button--${variant}`
      : `lounge-ui-button lounge-ui-button--${variant} lounge-ui-button--${size}`;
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

/** What a host installs on `globalThis.loungeUi` for serialised page UI. */
export interface LoungePageRuntime {
  readonly createButton: typeof createButton;
  readonly createInput: typeof createInput;
  readonly createMultiSearchSelect: typeof createMultiSearchSelect;
  readonly createSearchSelect: typeof createSearchSelect;
  readonly createSelect: typeof createSelect;
  readonly styles: string;
}
