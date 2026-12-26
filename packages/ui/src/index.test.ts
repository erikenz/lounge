/**
 * Factory tests for the design system's controls.
 *
 * The factories run against the same small fake DOM the settings dialog's suite
 * models (see its test file for the rationale): the factories are exercised
 * end-to-end here on Node — markup shape, the items they hand the element, the
 * value round-trip and the `valuechange` wiring — while the elements' real
 * behavior is ui-sdk's own tested territory and the app's browser smoke test.
 */
// oxlint-disable max-classes-per-file -- the fake DOM models the element and document pair the factories touch, as the settings dialog's suite does.
import { describe, expect, it, vi } from "vitest";

import {
  createButton,
  createInput,
  createMultiSearchSelect,
  createSearchSelect,
  createSelect,
} from "./index";

/** Minimal element stand-in: only the DOM surface the factories touch. */
class FakeElement {
  id = "";
  className = "";
  textContent = "";
  title = "";
  hidden = false;
  disabled = false;
  value = "";
  type = "";
  placeholder = "";
  items?: unknown;
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parent: FakeElement | undefined;
  readonly listeners = new Map<
    string,
    ((event: { detail?: unknown; type: string }) => void)[]
  >();

  tagName: string;

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.children.length = 0;
    this.append(...nodes);
  }

  addEventListener(
    type: string,
    listener: (event: { detail?: unknown; type: string }) => void
  ): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(
    type: string,
    listener: (event: { detail?: unknown; type: string }) => void
  ): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((entry) => entry !== listener)
    );
  }

  dispatch(type: string, detail: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ detail, type });
    }
  }
}

class FakeDocument {
  readonly body = new FakeElement("body");

  createElement(tagName: string): FakeElement {
    // `this` is the owner the real DOM would carry; the factories never read
    // it, but keeping the constructor's shape mirrors the real document.
    const element = new FakeElement(tagName);
    element.parent = this.body;
    return element;
  }
}

const doc = new FakeDocument();

/**
 * Reads a handle's element as the fake it was created from.
 *
 * The factories type their output against the real DOM; the test knows the
 * document it handed over is the fake, so this is the one boundary cast, the
 * same seam the settings dialog's suite uses.
 */
const fake = (element: HTMLElement): FakeElement =>
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- SAFETY: the seam cast points the other way in the factories; here the fake is the truth.
  element as unknown as FakeElement;

const OPTIONS = [
  { label: "English", value: "en" },
  { label: "Deutsch", value: "de" },
] as const;

// oxlint-disable-next-line anti-slop/no-chained-type-assertions, typescript/no-unsafe-type-assertion -- SAFETY: the fake document is what the factories run against; the type world never sees it.
const documentOf = doc as unknown as Document;

describe("createSearchSelect", () => {
  it("builds the combobox skeleton and offers its choices", () => {
    const select = createSearchSelect(documentOf, {
      ariaLabel: "Translation target language",
      placeholder: "Type to search…",
    });

    expect(select.root.tagName).toBe("ui-combobox");
    expect(select.root.getAttribute("auto-highlight")).toBe("always");
    expect(select.root.getAttribute("multiple")).toBeNull();
    expect(select.input.placeholder).toBe("Type to search…");
    expect(
      fake(select.root).children.some((child) => child.tagName === "template")
    ).toBe(true);

    select.setOptions([...OPTIONS]);
    expect(fake(select.root).items).toEqual([
      { label: "English", value: "en" },
      { label: "Deutsch", value: "de" },
    ]);
  });

  it("round-trips the value and reports the user's pick", () => {
    const select = createSearchSelect(documentOf, {
      ariaLabel: "Language",
      placeholder: "Type to search…",
    });

    // A programmatic write fires no event: the host prefills silently.
    const onValue = vi.fn<(value: string | null) => void>();
    const unsubscribe = select.onValue(onValue);
    select.setValue("de");
    expect(onValue).not.toHaveBeenCalled();
    expect(select.getValue()).toBe("de");

    // The user's pick comes back through the event, nulls included.
    fake(select.root).dispatch("valuechange", { value: "en" });
    expect(onValue).toHaveBeenCalledWith("en");
    fake(select.root).dispatch("valuechange", { value: null });
    expect(onValue).toHaveBeenCalledWith(null);

    // The subscription ends: no further calls.
    unsubscribe();
    fake(select.root).dispatch("valuechange", { value: "de" });
    expect(onValue).toHaveBeenCalledTimes(2);
  });

  it("disables through the element's own property", () => {
    const select = createSearchSelect(documentOf, {
      ariaLabel: "Language",
      placeholder: "",
    });
    select.setDisabled(true);
    expect(fake(select.root).disabled).toBe(true);
    select.setDisabled(false);
    expect(fake(select.root).disabled).toBe(false);
  });
});

describe("createMultiSearchSelect", () => {
  it("marks the element multiple, chips included", () => {
    const select = createMultiSearchSelect(documentOf, {
      ariaLabel: "Languages you speak",
      placeholder: "Type to add…",
    });

    expect(fake(select.root).getAttribute("multiple")).toBe("");
    // The chip template is what makes the element render removable chips.
    const template = fake(select.root).children.find(
      (child) => child.tagName === "template"
    );
    const tags = template?.children.map((child) => child.tagName) ?? [];
    expect(tags).toContain("ui-combobox-item");
    expect(tags).toContain("ui-combobox-chip");
  });

  it("sends arrays as they arrive, empty included", () => {
    const select = createMultiSearchSelect(documentOf, {
      ariaLabel: "Languages",
      placeholder: "",
    });

    select.setValue(["es", "de"]);
    expect(select.getValue()).toStrictEqual(["es", "de"]);

    const onValue = vi.fn<(value: readonly string[]) => void>();
    select.onValue(onValue);
    fake(select.root).dispatch("valuechange", { value: ["es", "de", "en"] });
    expect(onValue).toHaveBeenCalledWith(["es", "de", "en"]);
    // Clearing is a choice, not a silence: the empty array is reported too.
    fake(select.root).dispatch("valuechange", { value: [] });
    expect(onValue).toHaveBeenLastCalledWith([]);
  });
});

describe("createSelect", () => {
  it("builds the select skeleton with trigger, value and content", () => {
    const select = createSelect(documentOf, {
      ariaLabel: "Filter Watch Later",
      placeholder: "All",
    });

    expect(select.root.tagName).toBe("ui-select");
    expect(select.root.getAttribute("placeholder")).toBe("All");
    expect(select.trigger.getAttribute("aria-label")).toBe(
      "Filter Watch Later"
    );
    const tags = fake(select.root).children.map((child) => child.tagName);
    expect(tags).toEqual(["ui-select-trigger", "ui-select-content"]);
  });

  it("rebuilds option items and round-trips the selection", () => {
    const select = createSelect(documentOf, { ariaLabel: "Filter" });
    select.setOptions([
      { label: "All (7)", value: "all" },
      { label: "Watched (2)", value: "watched" },
    ]);

    const content = fake(select.root).children.find(
      (child) => child.tagName === "ui-select-content"
    );
    expect(content?.children.map((item) => item.getAttribute("value"))).toEqual(
      ["all", "watched"]
    );
    expect(content?.children[0]?.children[0]?.textContent).toBe("All (7)");

    const onValue = vi.fn<(value: string | null) => void>();
    const unsubscribe = select.onValue(onValue);
    select.setValue("watched");
    expect(onValue).not.toHaveBeenCalled();
    expect(select.getValue()).toBe("watched");

    fake(select.root).dispatch("valuechange", { value: "all" });
    expect(onValue).toHaveBeenCalledWith("all");
    unsubscribe();
    fake(select.root).dispatch("valuechange", { value: "watched" });
    expect(onValue).toHaveBeenCalledTimes(1);
  });

  it("disables through the select element", () => {
    const select = createSelect(documentOf, { ariaLabel: "Filter" });
    select.setDisabled(true);
    expect(fake(select.root).disabled).toBe(true);
    select.setDisabled(false);
    expect(fake(select.root).disabled).toBe(false);
  });
});

describe("createInput", () => {
  it("wraps the native input with the input group and clear button", () => {
    const input = createInput(documentOf, {
      ariaLabel: "Search Watch Later",
      clearLabel: "Clear search",
      placeholder: "Search…",
      type: "search",
    });

    expect(input.root.tagName).toBe("ui-input-group");
    expect(input.input.type).toBe("search");
    expect(input.input.placeholder).toBe("Search…");
    expect(input.input.getAttribute("aria-label")).toBe("Search Watch Later");
    const tags = fake(input.root).children.map((child) => child.tagName);
    expect(tags).toEqual(["ui-input", "ui-input-clear"]);
  });

  it("round-trips values and reports valuechange", () => {
    const input = createInput(documentOf, { ariaLabel: "Search" });
    const [field] = fake(input.root).children;
    if (field === undefined) {
      throw new Error("missing ui-input");
    }
    const onValue = vi.fn<(value: string) => void>();
    const unsubscribe = input.onValue(onValue);

    input.setValue("boss");
    expect(input.getValue()).toBe("boss");
    expect(onValue).not.toHaveBeenCalled();

    field.dispatch("valuechange", { value: "bosses" });
    expect(onValue).toHaveBeenCalledWith("bosses");
    unsubscribe();
    field.dispatch("valuechange", { value: "ignored" });
    expect(onValue).toHaveBeenCalledTimes(1);
  });

  it("disables the field and its native input", () => {
    const input = createInput(documentOf, { ariaLabel: "Search" });
    input.setDisabled(true);
    expect(input.input.disabled).toBe(true);
    const [field] = fake(input.root).children;
    expect(field?.getAttribute("disabled")).toBe("");

    input.setDisabled(false);
    expect(input.input.disabled).toBe(false);
    expect(field?.getAttribute("disabled")).toBeNull();
  });
});

describe("createButton", () => {
  it("wraps a labeled button and listens for actions", () => {
    const button = createButton(documentOf, { label: "Sync now" });

    expect(button.root.tagName).toBe("ui-button");
    expect(button.button.type).toBe("button");
    expect(button.button.textContent).toBe("Sync now");

    const onAction = vi.fn();
    const unsubscribe = button.onAction(onAction);
    fake(button.root).dispatch("action", {});
    expect(onAction).toHaveBeenCalledOnce();
    unsubscribe();
    fake(button.root).dispatch("action", {});
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("sets an aria label for icon-only buttons and disables them", () => {
    const button = createButton(documentOf, { ariaLabel: "Save" });
    expect(button.button.getAttribute("aria-label")).toBe("Save");
    button.setDisabled(true);
    expect(fake(button.root).disabled).toBe(true);
  });
});
