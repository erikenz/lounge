/**
 * Boundary tests for the in-page settings dialog.
 *
 * The dialog is DOM code inside the preload, and its call site is untestable;
 * the `document`, command senders/subscriptions and `warn` options are the test
 * seam. This file drives the component through a hand-built fake document (no
 * jsdom) that models only the members the dialog touches, so the whole DOM
 * surface is asserted: open/close behavior, cards, controls, two-click arming,
 * live updates and typing preservation.
 */
// oxlint-disable max-classes-per-file -- the fake DOM models the element and document pair the dialog touches.
import type {
  AppCommand,
  AppState,
  PluginState,
  PluginStateEntry,
  SettingsCommand,
  SettingsDialogCommand,
  UpdateCommand,
  UpdateState,
} from "@lounge/ipc";
import { afterEach, describe, expect, it, vi } from "vitest";

import { startSettingsDialog } from "./settings-dialog";
import type { SettingsDialogOptions } from "./settings-dialog";

type Listener = (event: {
  detail?: unknown;
  key?: string;
  type: string;
}) => void;

/** Minimal element stand-in: only the DOM surface the dialog actually uses. */
class FakeElement {
  id = "";
  className = "";
  textContent = "";
  title = "";
  hidden = false;
  disabled = false;
  checked = false;
  selected = false;
  value = "";
  /** The choices a `ui-combobox` renders from its `items` property. */
  items?: unknown;
  type = "";
  min = "";
  max = "";
  step = "";
  htmlFor = "";
  scrollTop = 0;
  /**
   * The focused element of this subtree, mirroring `ShadowRoot.activeElement`.
   * Only meaningful when {@link isShadowRoot} is set; the fake otherwise
   * tracks focus on the owning document (as a plain document would).
   */
  activeElement: FakeElement | null = null;
  isShadowRoot = false;
  readonly dataset: { focusId?: string; tip?: string } = {};
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parent: FakeElement | undefined;
  shadow: FakeElement | undefined;
  private readonly listeners = new Map<string, Listener[]>();
  private readonly owner: FakeDocument;
  readonly tagName: string;

  constructor(tagName: string, owner: FakeDocument) {
    this.tagName = tagName;
    this.owner = owner;
  }

  get valueAsNumber(): number {
    return this.value === "" ? Number.NaN : Number(this.value);
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.detach();
      node.parent = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) {
      child.parent = undefined;
    }
    this.children.length = 0;
    this.append(...nodes);
  }

  remove(): void {
    // The root is captured before detaching: afterwards the element has no
    // parent chain, and the focused control's removal must still clear the
    // shadow's focus, like a real `ShadowRoot` whose active element left.
    const top = fakeRoot(this);
    this.detach();
    if (top.isShadowRoot) {
      if (top.activeElement === this) {
        top.activeElement = null;
      }
    } else if (this.owner.activeElement === this) {
      this.owner.activeElement = this.owner.body;
    }
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((entry) => entry !== listener)
    );
  }

  dispatch(type: string, event: { detail?: unknown; key?: string } = {}): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ ...event, type });
    }
  }

  focus(): void {
    // Real shadow semantics: focus inside a shadow tree is tracked by the
    // shadow root, not by `document`. The dialog reads the root, so the fake
    // must route the two kinds of focus the same way.
    const top = fakeRoot(this);
    if (top.isShadowRoot) {
      top.activeElement = this;
      return;
    }
    this.owner.activeElement = this;
  }

  attachShadow(): FakeElement {
    const shadow = new FakeElement("#shadow-root", this.owner);
    shadow.isShadowRoot = true;
    this.shadow = shadow;
    return shadow;
  }

  private detach(): void {
    const { parent } = this;
    if (parent === undefined) {
      return;
    }
    const index = parent.children.indexOf(this);
    if (index !== -1) {
      parent.children.splice(index, 1);
    }
    this.parent = undefined;
  }
}

/** Walks to the top of a fake element's parent chain. */
const fakeRoot = (element: FakeElement): FakeElement => {
  let top = element;
  while (top.parent !== undefined) {
    top = top.parent;
  }
  return top;
};

/** The dialog's `document` seam, built over mutable fake state. */
class FakeDocument {
  readonly body = new FakeElement("body", this);
  readonly documentElement = new FakeElement("html", this);
  activeElement: FakeElement = this.body;
  private readonly listeners = new Map<string, Listener[]>();

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((entry) => entry !== listener)
    );
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.length ?? 0;
  }

  dispatchKey(key: string): void {
    for (const listener of this.listeners.get("keydown") ?? []) {
      listener({ key, type: "keydown" });
    }
  }
}

// `focusedId` uses `instanceof HTMLElement`; Node has no such global, so the
// fake element class stands in for it while this suite runs.
vi.stubGlobal("HTMLElement", FakeElement);

/** Every element in a subtree, in document order. */
const allElements = (root: FakeElement): FakeElement[] => {
  const result: FakeElement[] = [];
  const visit = (element: FakeElement): void => {
    result.push(element);
    for (const child of element.children) {
      visit(child);
    }
  };
  visit(root);
  return result;
};

const hostOf = (doc: FakeDocument): FakeElement | undefined =>
  doc.body.children.find((child) => child.id === "lounge-settings-dialog");

const dialogElements = (doc: FakeDocument): FakeElement[] => {
  const host = hostOf(doc);
  return host?.shadow === undefined ? [] : allElements(host.shadow);
};

const findByText = (
  doc: FakeDocument,
  tagName: string,
  text: string
): FakeElement | undefined =>
  dialogElements(doc).find(
    (element) => element.tagName === tagName && element.textContent === text
  );

const button = (doc: FakeDocument, text: string): FakeElement => {
  const found = findByText(doc, "button", text);
  if (found === undefined) {
    throw new Error(`no button labelled "${text}"`);
  }
  return found;
};

const maybeButton = (
  doc: FakeDocument,
  text: string
): FakeElement | undefined => findByText(doc, "button", text);

const fieldControl = (doc: FakeDocument, id: string): FakeElement => {
  const found = dialogElements(doc).find(
    (element) => element.id === id && element.tagName !== "label"
  );
  if (found === undefined) {
    throw new Error(`no control with id "${id}"`);
  }
  return found;
};

/** The `ui-combobox` a searchable control is built on, via its search input. */
const comboboxRoot = (doc: FakeDocument, id: string): FakeElement => {
  const input = fieldControl(doc, id);
  let node = input.parent;
  while (node !== undefined && node.tagName !== "ui-combobox") {
    node = node.parent;
  }
  if (node === undefined) {
    throw new Error(`no combobox root for "${id}"`);
  }
  return node;
};

const plugin = (
  overrides: Partial<PluginStateEntry> & Pick<PluginStateEntry, "id">
): PluginStateEntry => ({
  enabled: false,
  name: overrides.id,
  ...overrides,
});

const updateState = (overrides: Partial<UpdateState> = {}): UpdateState => ({
  canUpdate: true,
  checkOnStart: true,
  currentVersion: "0.10.1",
  error: null,
  progressPercent: null,
  release: null,
  releasesUrl: "https://github.com/erikenz/lounge/releases",
  status: "idle",
  ...overrides,
});

const updateRelease = {
  changelogUrl: "https://github.com/erikenz/lounge/releases/tag/v0.11.0",
  version: "0.11.0",
};

interface Handlers {
  readonly appCommands: AppCommand[];
  readonly appStates: ((state: AppState) => void)[];
  readonly pluginStates: ((state: PluginState) => void)[];
  readonly settings: SettingsCommand[];
  readonly updateStates: ((state: UpdateState) => void)[];
  readonly updates: UpdateCommand[];
  readonly warns: string[];
}

const createHarness = (
  options: {
    readonly rejectSettings?: (command: SettingsCommand) => Error | undefined;
  } = {}
) => {
  const fake = new FakeDocument();
  const document = canonicalDocument(fake);
  const handlers: Handlers = {
    appCommands: [],
    appStates: [],
    pluginStates: [],
    settings: [],
    updateStates: [],
    updates: [],
    warns: [],
  };
  let openHandler: ((command: SettingsDialogCommand) => void) | undefined;
  const dialogOptions: SettingsDialogOptions = {
    document,
    sendSettings: (command) => {
      handlers.settings.push(command);
      const rejection = options.rejectSettings?.(command);
      return rejection === undefined
        ? Promise.resolve()
        : Promise.reject(rejection);
    },
    sendApp: (command) => {
      handlers.appCommands.push(command);
      return Promise.resolve();
    },
    sendUpdate: (command) => {
      handlers.updates.push(command);
      return Promise.resolve();
    },
    subscribeAppState: (handler) => {
      handlers.appStates.push(handler);
      return () => {
        const index = handlers.appStates.indexOf(handler);
        if (index !== -1) {
          handlers.appStates.splice(index, 1);
        }
      };
    },
    subscribePluginState: (handler) => {
      handlers.pluginStates.push(handler);
      return () => {
        const index = handlers.pluginStates.indexOf(handler);
        if (index !== -1) {
          handlers.pluginStates.splice(index, 1);
        }
      };
    },
    subscribeSettingsDialog: (handler) => {
      openHandler = handler;
      return () => {
        if (openHandler === handler) {
          openHandler = undefined;
        }
      };
    },
    subscribeUpdateState: (handler) => {
      handlers.updateStates.push(handler);
      return () => {
        const index = handlers.updateStates.indexOf(handler);
        if (index !== -1) {
          handlers.updateStates.splice(index, 1);
        }
      };
    },
    warn: (message) => {
      handlers.warns.push(message);
    },
  };

  const dialog = startSettingsDialog(dialogOptions);

  return {
    dialog,
    document: fake,
    handlers,
    /** The dialog's shadow root, for focus assertions and setup. */
    shadowRoot: (): FakeElement => {
      const host = fake.body.children.find(
        (child) => child.shadow !== undefined
      );
      if (host === undefined || host.shadow === undefined) {
        throw new Error("the dialog host is not in the document");
      }
      return host.shadow;
    },
    open: () => {
      if (openHandler === undefined) {
        throw new Error("the dialog did not subscribe to its open command");
      }
      openHandler({ action: "open" });
    },
    pushAppState: (state: Partial<AppState>) => {
      const full: AppState = {
        customTheme: false,
        isMac: false,
        menuAutoHide: false,
        resumeOnStart: false,
        themeMode: "system",
        ...state,
      };
      for (const handler of handlers.appStates) {
        handler(full);
      }
    },
    pushPluginState: (state: PluginState) => {
      for (const handler of handlers.pluginStates) {
        handler(state);
      }
    },
    pushUpdateState: (state: UpdateState) => {
      for (const handler of handlers.updateStates) {
        handler(state);
      }
    },
  };
};

/** One cast at the seam, with the safety argument stated once. */
const canonicalDocument = (fake: FakeDocument): Document =>
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the dialog only calls createElement, add/removeEventListener, activeElement, body and documentElement on this fake; every member it touches is modeled above.
  fake as unknown as Document;

describe("settings dialog", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe(startSettingsDialog, () => {
    it("adds nothing to the page until main sends the open command", () => {
      const harness = createHarness();

      expect(hostOf(harness.document)).toBeUndefined();

      harness.open();

      const host = hostOf(harness.document);

      expect(host?.shadow).toBeDefined();
      expect(findByText(harness.document, "h1", "Settings")).toBeDefined();
      expect(findByText(harness.document, "h2", "Options")).toBeDefined();
      expect(findByText(harness.document, "h2", "Core plugins")).toBeDefined();
      expect(
        findByText(harness.document, "h2", "External plugins")
      ).toBeDefined();
      expect(findByText(harness.document, "h2", "General")).toBeDefined();
      expect(findByText(harness.document, "h2", "Appearance")).toBeDefined();
      expect(findByText(harness.document, "p", "connecting…")).toBeUndefined();
      expect(
        findByText(harness.document, "p", "No external plugins installed.")
      ).toBeDefined();
      expect(host?.shadow?.children[0]?.tagName).toBe("style");
    });

    it("switches between the general view and a plugin view from the sidebar", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: true,
            id: "sleep-timer",
            name: "Sleep timer",
          }),
          plugin({ enabled: false, id: "vim-mode", name: "Vim mode" }),
        ],
      });

      const views = (): FakeElement[] =>
        dialogElements(harness.document).filter(
          (element) => element.className === "lounge-ui-settings-view"
        );

      // View order: general, appearance, plugin container, then one wrapper
      // per plugin in snapshot order.
      expect(views()[0]?.hidden).toBe(false);
      expect(views()[1]?.hidden).toBe(true);
      expect(
        views()
          .slice(2)
          .every((view) => view.hidden)
      ).toBe(true);

      const sleepNav = button(harness.document, "Sleep timer");

      sleepNav.dispatch("click");

      expect(
        button(harness.document, "Sleep timer").attributes.get("aria-current")
      ).toBe("page");
      expect(views()[0]?.hidden).toBe(true);
      expect(views()[1]?.hidden).toBe(true);
      expect(views()[2]?.hidden).toBe(false);
      expect(views()[3]?.hidden).toBe(false);
      expect(views()[4]?.hidden).toBe(true);

      button(harness.document, "General").dispatch("click");

      expect(views()[0]?.hidden).toBe(false);
      expect(views()[1]?.hidden).toBe(true);

      button(harness.document, "Appearance").dispatch("click");

      expect(
        button(harness.document, "Appearance").attributes.get("aria-current")
      ).toBe("page");
      expect(views()[0]?.hidden).toBe(true);
      expect(views()[1]?.hidden).toBe(false);
      expect(views()[2]?.hidden).toBe(true);
    });

    it("closes with its close button and with Esc, and not on a click outside", () => {
      const harness = createHarness();
      harness.open();

      expect(harness.document.listenerCount("click")).toBe(0);

      harness.document.body.dispatch("click");

      expect(hostOf(harness.document)).toBeDefined();

      button(harness.document, "×").dispatch("click");

      expect(hostOf(harness.document)).toBeUndefined();

      harness.open();
      harness.document.dispatchKey("Escape");

      expect(hostOf(harness.document)).toBeUndefined();
    });

    it("ignores Esc while closed and reopens a single dialog element", () => {
      const harness = createHarness();

      harness.document.dispatchKey("Escape");

      expect(hostOf(harness.document)).toBeUndefined();

      harness.open();
      harness.open();

      expect(
        harness.document.body.children.filter(
          (child) => child.id === "lounge-settings-dialog"
        )
      ).toHaveLength(1);
    });

    it("renders cards with effective defaults, warning, failed badge and panel rules", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            defaults: { minutes: 30 },
            description: "Pauses playback at zero",
            enabled: true,
            failedToStart: "setup threw",
            hasPanel: true,
            id: "sleep-timer",
            name: "Sleep timer",
            settings: {
              fields: [
                {
                  key: "minutes",
                  label: "Default minutes",
                  type: "number",
                },
              ],
            },
            warning: "Injects into the page",
          }),
          plugin({
            enabled: false,
            hasPanel: true,
            id: "disabled-panel",
            name: "Disabled panel",
            settings: {
              fields: [{ key: "minutes", label: "Minutes", type: "number" }],
            },
          }),
          plugin({
            defaults: { flag: true },
            enabled: true,
            id: "no-panel",
            name: "No panel",
            settings: {
              fields: [{ key: "flag", label: "Flag", type: "boolean" }],
            },
            values: { flag: false },
          }),
        ],
      });

      expect(findByText(harness.document, "span", "Sleep timer")).toBeDefined();
      expect(
        findByText(harness.document, "p", "Pauses playback at zero")
      ).toBeDefined();
      expect(
        findByText(harness.document, "p", "Failed to start: setup threw")
      ).toBeDefined();

      // The injection warning is a tooltip beside the plugin title, not a body
      // paragraph.
      const warning = dialogElements(harness.document).find(
        (element) => element.className === "lounge-ui-warning-bubble"
      );

      expect(warning).toBeDefined();
      expect(warning?.dataset.tip).toBe("Injects into the page");
      expect(warning?.attributes.get("aria-label")).toContain(
        "Injects into the page"
      );
      expect(
        findByText(harness.document, "p", "Injects into the page")
      ).toBeUndefined();

      // Effective value: no stored minutes, so the schema default shows.
      const minutes = fieldControl(harness.document, "sleep-timer::minutes");

      expect(minutes.value).toBe("30");
      expect(minutes.disabled).toBe(false);

      // Stored false beats the schema default true on the boolean control.
      const flag = fieldControl(harness.document, "no-panel::flag");

      expect(flag.checked).toBe(false);

      // Disabled plugin: fields inert, but still visible; no Open panel button.
      const offField = fieldControl(
        harness.document,
        "disabled-panel::minutes"
      );

      expect(offField.disabled).toBe(true);
      expect(
        dialogElements(harness.document).filter(
          (element) =>
            element.tagName === "section" &&
            element.className === "lounge-ui-card lounge-ui-card--off"
        )
      ).toHaveLength(1);

      // Only the enabled panel owner gets "Open panel".
      expect(maybeButton(harness.document, "Open panel")).toBeDefined();
      expect(
        dialogElements(harness.document).filter(
          (element) =>
            element.tagName === "button" && element.textContent === "Open panel"
        )
      ).toHaveLength(1);

      expect(
        findByText(harness.document, "p", "3 plugins · 2 enabled")
      ).toBeUndefined();
    });

    it("hides Open panel for a disabled plugin and for one with no panel", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: false,
            hasPanel: true,
            id: "off-panel",
            name: "Off panel",
          }),
          plugin({ enabled: true, id: "no-panel", name: "No panel" }),
        ],
      });

      expect(maybeButton(harness.document, "Open panel")).toBeUndefined();
    });

    it("arms the first click for an injecting plugin and confirms on the second", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: false,
            id: "lyrics",
            name: "Lyrics",
            warning: "Injects into the page",
          }),
        ],
      });

      button(harness.document, "Disabled").dispatch("click");

      expect(harness.handlers.settings).toStrictEqual([]);

      const armed = button(harness.document, "Confirm enable");

      expect(armed.className).toContain("armed");

      armed.dispatch("click");

      expect(harness.handlers.settings).toStrictEqual([
        { action: "enable", confirmedWarning: true, pluginId: "lyrics" },
      ]);
    });

    it("enables a plain plugin on the first click and disables without confirmation", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({ enabled: false, id: "plain", name: "Plain" }),
          plugin({ enabled: true, id: "on", name: "On" }),
        ],
      });

      button(harness.document, "Disabled").dispatch("click");
      button(harness.document, "Enabled").dispatch("click");

      expect(harness.handlers.settings).toStrictEqual([
        { action: "enable", pluginId: "plain" },
        { action: "disable", pluginId: "on" },
      ]);
    });

    it("sends set-config through debounced fields, immediate toggles and actions", () => {
      vi.useFakeTimers();
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: true,
            id: "precise-volume",
            name: "Precise volume",
            settings: {
              fields: [
                { key: "step", label: "Step", type: "number" },
                { key: "remember", label: "Remember", type: "boolean" },
                { key: "label", label: "Label", type: "string" },
              ],
            },
          }),
        ],
      });

      const number = fieldControl(harness.document, "precise-volume::step");
      number.value = "0.02";
      number.dispatch("input");

      // Debounced: nothing leaves until the timer fires.
      expect(harness.handlers.settings).toStrictEqual([]);

      vi.advanceTimersByTime(250);

      expect(harness.handlers.settings).toStrictEqual([
        {
          action: "set-config",
          path: "step",
          pluginId: "precise-volume",
          value: 0.02,
        },
      ]);

      const text = fieldControl(harness.document, "precise-volume::label");
      text.value = "main";
      text.dispatch("input");
      vi.advanceTimersByTime(250);

      expect(harness.handlers.settings).toContainEqual({
        action: "set-config",
        path: "label",
        pluginId: "precise-volume",
        value: "main",
      });

      const checkbox = fieldControl(
        harness.document,
        "precise-volume::remember"
      );
      checkbox.checked = true;
      checkbox.dispatch("change");

      expect(harness.handlers.settings).toContainEqual({
        action: "set-config",
        path: "remember",
        pluginId: "precise-volume",
        value: true,
      });

      button(harness.document, "Reset to defaults").dispatch("click");

      // Reset asks first: the click opens the confirmation dialog and sends
      // nothing by itself.
      expect(harness.handlers.settings).not.toContainEqual({
        action: "reset-config",
        pluginId: "precise-volume",
      });

      button(harness.document, "Reset settings").dispatch("click");

      expect(harness.handlers.settings).toContainEqual({
        action: "reset-config",
        pluginId: "precise-volume",
      });
    });

    it("confirms, cancels and Escapes the reset dialog without sending early", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({ enabled: true, id: "sleep-timer", name: "Sleep timer" }),
        ],
      });

      const backdrop = (): FakeElement | undefined =>
        dialogElements(harness.document).find(
          (element) => element.className === "lounge-ui-confirm-backdrop"
        );

      expect(backdrop()?.hidden).toBe(true);

      const reset = button(harness.document, "Reset to defaults");

      expect(reset.className).toContain("lounge-ui-button--destructive");

      reset.dispatch("click");

      expect(backdrop()?.hidden).toBe(false);
      expect(
        dialogElements(harness.document).find(
          (element) => element.className === "lounge-ui-confirm-message"
        )?.textContent
      ).toContain("Sleep timer");
      expect(harness.handlers.settings).toStrictEqual([]);

      button(harness.document, "Cancel").dispatch("click");

      expect(backdrop()?.hidden).toBe(true);
      expect(harness.handlers.settings).toStrictEqual([]);

      // Esc closes the confirm dialog only; the settings dialog stays open.
      button(harness.document, "Reset to defaults").dispatch("click");
      harness.document.dispatchKey("Escape");

      expect(backdrop()?.hidden).toBe(true);
      expect(hostOf(harness.document)).toBeDefined();
      expect(harness.handlers.settings).toStrictEqual([]);
    });

    it("renders a multi-select as a searchable combobox that sends the picked set", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: true,
            id: "synced-lyrics",
            name: "Synced lyrics",
            settings: {
              fields: [
                {
                  key: "knownLanguages",
                  label: "Languages you speak",
                  options: [
                    { label: "English", value: "en" },
                    { label: "Spanish", value: "es" },
                    { label: "German", value: "de" },
                  ],
                  type: "multi-select",
                },
              ],
            },
            values: { knownLanguages: ["es", "de"] },
          }),
        ],
      });

      const box = comboboxRoot(
        harness.document,
        "synced-lyrics::knownLanguages"
      );

      // Every choice is offered, as data the element renders into its list.
      // SAFETY: the fake element stores what the factory assigned; the shape is
      // this test's own input reflected back.
      const options = box.items as
        | { label: string; value: string }[]
        | undefined;

      expect(options?.map((option) => option.value)).toStrictEqual([
        "en",
        "es",
        "de",
      ]);
      // The stored set is what the element holds: two chips, "en" not picked.
      expect(box.value).toStrictEqual(["es", "de"]);

      // Pick one more: the event's array goes out as the stored array, in pick
      // order — the element reports the user's sequence, and the plugin's schema
      // owns any ordering beyond it.
      box.dispatch("valuechange", { detail: { value: ["es", "de", "en"] } });

      expect(harness.handlers.settings).toContainEqual({
        action: "set-config",
        path: "knownLanguages",
        pluginId: "synced-lyrics",
        value: ["es", "de", "en"],
      });

      // Clear everything: still a write, not a skipped send.
      box.dispatch("valuechange", { detail: { value: [] } });

      expect(harness.handlers.settings).toContainEqual({
        action: "set-config",
        path: "knownLanguages",
        pluginId: "synced-lyrics",
        value: [],
      });
    });

    it("renders a searchable select as a combobox that sends the picked value", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: true,
            id: "synced-lyrics",
            name: "Synced lyrics",
            settings: {
              fields: [
                {
                  key: "targetLang",
                  label: "Translation target language",
                  options: [
                    { label: "English", value: "en" },
                    { label: "German", value: "de" },
                    { label: "Portuguese", value: "pt" },
                  ],
                  searchable: true,
                  type: "select",
                },
              ],
            },
            values: { targetLang: "pt" },
          }),
        ],
      });

      const box = comboboxRoot(harness.document, "synced-lyrics::targetLang");

      expect(box.tagName).toBe("ui-combobox");
      // The stored value is what the input shows: searchable over 249 options.
      expect(box.value).toBe("pt");

      // Pick another: a discrete choice writes immediately, no debounce.
      box.dispatch("valuechange", { detail: { value: "de" } });

      expect(harness.handlers.settings).toContainEqual({
        action: "set-config",
        path: "targetLang",
        pluginId: "synced-lyrics",
        value: "de",
      });

      // Clearing the input sends nothing: the field has no meaningful empty
      // state, so the stored value stands until a real choice is made.
      const sent = harness.handlers.settings.filter(
        (command) => command.action === "set-config"
      );
      box.dispatch("valuechange", { detail: { value: null } });

      expect(
        harness.handlers.settings.filter(
          (command) => command.action === "set-config"
        )
      ).toHaveLength(sent.length);
    });

    it("falls back to the first choice when a searchable select holds an unknown value", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: true,
            id: "synced-lyrics",
            name: "Synced lyrics",
            settings: {
              fields: [
                {
                  key: "targetLang",
                  label: "Translation target language",
                  options: [
                    { label: "English", value: "en" },
                    { label: "German", value: "de" },
                  ],
                  searchable: true,
                  type: "select",
                },
              ],
            },
            values: { targetLang: "xx" },
          }),
        ],
      });

      // Same rule as the native select: the control never hides a config the
      // plugin still holds behind an unfindable value.
      expect(
        comboboxRoot(harness.document, "synced-lyrics::targetLang").value
      ).toBe("en");
    });

    it("prefills a multi-select combobox from the schema default and reuses the control", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            defaults: { knownLanguages: ["en"] },
            enabled: true,
            id: "synced-lyrics",
            name: "Synced lyrics",
            settings: {
              fields: [
                {
                  key: "knownLanguages",
                  label: "Languages you speak",
                  options: [
                    { label: "English", value: "en" },
                    { label: "Spanish", value: "es" },
                  ],
                  type: "multi-select",
                },
              ],
            },
          }),
        ],
      });

      expect(
        comboboxRoot(harness.document, "synced-lyrics::knownLanguages").value
      ).toStrictEqual(["en"]);

      // A push that arrives while the control holds focus must not restomp the
      // picked set, like the other controls.
      fieldControl(harness.document, "synced-lyrics::knownLanguages").focus();
      harness.pushPluginState({
        plugins: [
          plugin({
            defaults: { knownLanguages: ["en"] },
            enabled: true,
            id: "synced-lyrics",
            name: "Synced lyrics",
            settings: {
              fields: [
                {
                  key: "knownLanguages",
                  label: "Languages you speak",
                  options: [
                    { label: "English", value: "en" },
                    { label: "Spanish", value: "es" },
                  ],
                  type: "multi-select",
                },
              ],
            },
          }),
        ],
      });

      expect(
        comboboxRoot(harness.document, "synced-lyrics::knownLanguages").value
      ).toStrictEqual(["en"]);
    });

    it("opens a panel and sends the update toggle on its respective channels", () => {
      const harness = createHarness();
      harness.open();
      harness.pushPluginState({
        plugins: [
          plugin({
            enabled: true,
            hasPanel: true,
            id: "sleep-timer",
            name: "Sleep timer",
          }),
        ],
      });

      button(harness.document, "Open panel").dispatch("click");

      expect(harness.handlers.settings).toStrictEqual([
        { action: "open-panel", pluginId: "sleep-timer" },
      ]);

      const box = fieldControl(harness.document, "lounge-check-on-start");
      box.checked = true;
      box.dispatch("change");

      expect(harness.handlers.updates).toStrictEqual([
        { action: "set-check-on-start", value: true },
      ]);
    });

    it("sends the menu auto-hide toggle on the app channel", () => {
      const harness = createHarness();
      harness.open();
      harness.pushAppState({
        customTheme: true,
        menuAutoHide: false,
        themeMode: "system",
      });

      const box = fieldControl(harness.document, "lounge-menu-auto-hide");

      expect(box.checked).toBe(false);

      box.checked = true;
      box.dispatch("change");

      expect(harness.handlers.appCommands).toStrictEqual([
        { action: "set-menu-auto-hide", value: true },
      ]);
    });

    it("sends the resume toggle on the app channel and follows pushed state", () => {
      const harness = createHarness();
      harness.open();
      harness.pushAppState({ resumeOnStart: false });

      const box = fieldControl(harness.document, "lounge-resume-on-start");

      expect(box.checked).toBe(false);

      box.checked = true;
      box.dispatch("change");

      expect(harness.handlers.appCommands).toStrictEqual([
        { action: "set-resume-on-start", value: true },
      ]);

      harness.pushAppState({ resumeOnStart: true });

      expect(box.checked).toBe(true);

      harness.pushAppState({ resumeOnStart: false });

      expect(box.checked).toBe(false);
    });

    it("hides the menu-bar card on macOS", () => {
      const harness = createHarness();
      harness.open();
      harness.pushAppState({ isMac: true });

      const box = fieldControl(harness.document, "lounge-menu-auto-hide");
      let card = box.parent;

      while (card !== undefined && card.tagName !== "section") {
        card = card.parent;
      }

      expect(card?.hidden).toBe(true);
    });

    it("renders the pushed menu auto-hide state on open and while open", () => {
      const harness = createHarness();
      harness.pushAppState({
        customTheme: true,
        menuAutoHide: true,
        themeMode: "system",
      });
      harness.open();

      const box = fieldControl(harness.document, "lounge-menu-auto-hide");

      expect(box.checked).toBe(true);

      harness.pushAppState({
        customTheme: true,
        menuAutoHide: false,
        themeMode: "system",
      });

      expect(box.checked).toBe(false);
    });

    it("keeps the menu checkbox unchanged while it holds focus", () => {
      const harness = createHarness();
      harness.open();
      harness.pushAppState({
        customTheme: true,
        menuAutoHide: true,
        themeMode: "system",
      });

      const box = fieldControl(harness.document, "lounge-menu-auto-hide");

      expect(box.checked).toBe(true);

      box.checked = false;
      box.focus();

      // The user's click sent false and main pushes the true value it still held:
      // the focused control is not rewritten mid-interaction.
      harness.pushAppState({
        customTheme: true,
        menuAutoHide: true,
        themeMode: "system",
      });

      expect(box.checked).toBe(false);

      box.remove();

      // Detaching the focused box already cleared the shadow's focus track;
      // this is the state the next push must read.
      expect(harness.shadowRoot().activeElement).toBeNull();

      harness.pushAppState({
        customTheme: true,
        menuAutoHide: false,
        themeMode: "system",
      });

      expect(box.checked).toBe(false);
    });

    it("edits custom theming and the color mode from the Appearance view", () => {
      const harness = createHarness();
      harness.open();
      harness.pushAppState({
        customTheme: false,
        menuAutoHide: false,
        themeMode: "light",
      });

      button(harness.document, "Appearance").dispatch("click");

      const customTheme = fieldControl(harness.document, "lounge-custom-theme");
      const mode = fieldControl(harness.document, "lounge-theme-mode");

      expect(customTheme.checked).toBe(false);
      expect(mode.value).toBe("light");

      customTheme.checked = true;
      customTheme.dispatch("change");
      mode.value = "dark";
      mode.dispatch("change");

      expect(harness.handlers.appCommands).toStrictEqual([
        { action: "set-custom-theme", value: true },
        { action: "set-theme-mode", value: "dark" },
      ]);

      harness.pushAppState({
        customTheme: true,
        menuAutoHide: false,
        themeMode: "system",
      });

      expect(mode.value).toBe("system");
      expect(customTheme.checked).toBe(true);
    });

    it("shows the installed version, status and update actions", () => {
      const harness = createHarness();
      harness.pushUpdateState(
        updateState({ checkOnStart: false, currentVersion: "0.10.1" })
      );
      harness.open();

      const box = fieldControl(harness.document, "lounge-check-on-start");

      expect(box.checked).toBe(false);
      expect(
        findByText(harness.document, "p", "Installed version 0.10.1")
      ).toBeDefined();
      expect(
        findByText(harness.document, "p", "Not checked yet.")
      ).toBeDefined();
      expect(button(harness.document, "Check for updates").disabled).toBe(
        false
      );
      expect(button(harness.document, "Download & install").hidden).toBe(true);
      expect(button(harness.document, "Release notes on GitHub")).toBeDefined();
    });

    it("sends the manual check, install and releases actions", () => {
      const harness = createHarness();
      harness.pushUpdateState(
        updateState({ release: updateRelease, status: "available" })
      );
      harness.open();

      button(harness.document, "Check for updates").dispatch("click");
      button(harness.document, "Download & install").dispatch("click");
      button(harness.document, "Release notes on GitHub").dispatch("click");

      expect(harness.handlers.updates).toStrictEqual([
        { action: "check" },
        { action: "install" },
        { action: "open-releases" },
      ]);
    });

    it("renders checking, downloading, installing and error states", () => {
      const harness = createHarness();
      harness.pushUpdateState(updateState({ status: "checking" }));
      harness.open();

      const checking = button(harness.document, "Checking…");

      expect(checking.disabled).toBe(true);

      harness.pushUpdateState(
        updateState({
          progressPercent: 37,
          release: updateRelease,
          status: "downloading",
        })
      );

      expect(
        findByText(harness.document, "p", "Downloading version 0.11.0… (37%)")
      ).toBeDefined();
      expect(button(harness.document, "Download & install").hidden).toBe(true);

      harness.pushUpdateState(
        updateState({
          error: "offline",
          release: updateRelease,
          status: "error",
        })
      );

      const failed = findByText(
        harness.document,
        "p",
        "Update failed: offline"
      );

      expect(failed?.className).toBe(
        "lounge-ui-status lounge-ui-status--error"
      );
      expect(button(harness.document, "Retry download").hidden).toBe(false);
    });

    it("disables the check button when this build cannot update itself", () => {
      const harness = createHarness();
      harness.pushUpdateState(updateState({ canUpdate: false }));
      harness.open();

      const check = button(harness.document, "Check for updates");

      expect(check.disabled).toBe(true);
      expect(
        findByText(
          harness.document,
          "p",
          "In-app updates are for AppImage, signed macOS and Windows builds. Please update this install through your package manager or GitHub Releases."
        )
      ).toBeDefined();
    });

    it("reports a rejected command in the status line", async () => {
      const harness = createHarness({
        rejectSettings: (command) =>
          command.action === "enable"
            ? new Error("injects and needs warning")
            : undefined,
      });
      harness.open();
      harness.pushPluginState({
        plugins: [plugin({ enabled: false, id: "plain", name: "Plain" })],
      });

      button(harness.document, "Disabled").dispatch("click");
      await Promise.resolve();

      expect(
        findByText(
          harness.document,
          "p",
          "enable rejected: injects and needs warning"
        )
      ).toBeDefined();
    });

    it("signature-guards identical pushes and preserves the focused control's typing", () => {
      const harness = createHarness();
      harness.open();
      const state: PluginState = {
        plugins: [
          plugin({
            enabled: true,
            id: "channel",
            name: "Channel",
            settings: {
              fields: [{ key: "name", label: "Channel name", type: "string" }],
            },
            values: { name: "old" },
          }),
        ],
      };
      harness.pushPluginState(state);

      const control = fieldControl(harness.document, "channel::name");
      control.focus();
      control.value = "typing";

      // Identical snapshot: skipped entirely, so the same node is still there.
      harness.pushPluginState(structuredClone(state));

      expect(fieldControl(harness.document, "channel::name")).toBe(control);
      expect(control.value).toBe("typing");

      // A changed snapshot rebuilds, but reuses the focused control and keeps the
      // in-progress text and caret.
      harness.pushPluginState({
        plugins: state.plugins.map((current) => ({
          ...current,
          values: { name: "server-value" },
        })),
      });

      expect(fieldControl(harness.document, "channel::name")).toBe(control);
      expect(control.value).toBe("typing");
      // The rebuild restores focus through the dialog's shadow root — reading
      // `document.activeElement` here would report the host and lose it.
      expect(harness.shadowRoot().activeElement).toBe(control);
    });

    it("keeps the updates checkbox unchanged while it holds focus", () => {
      const harness = createHarness();
      harness.open();
      harness.pushUpdateState(updateState({ checkOnStart: true }));

      const box = fieldControl(harness.document, "lounge-check-on-start");

      expect(box.checked).toBe(true);

      box.checked = false;
      box.focus();

      // The user's click sent false and main pushes the true value it still held:
      // the focused control is not rewritten mid-interaction.
      harness.pushUpdateState(updateState({ checkOnStart: true }));

      expect(box.checked).toBe(false);

      box.remove();

      // Detaching the focused box already cleared the shadow's focus track.
      expect(harness.shadowRoot().activeElement).toBeNull();

      harness.pushUpdateState(updateState({ checkOnStart: false }));

      expect(box.checked).toBe(false);
    });

    it("renders state pushed while closed on the next open", () => {
      const harness = createHarness();
      harness.pushPluginState({
        plugins: [plugin({ enabled: true, id: "late", name: "Late plugin" })],
      });

      harness.open();

      expect(findByText(harness.document, "span", "Late plugin")).toBeDefined();
    });

    it("stop removes the dialog, unsubscribes and stops listening for Escape", () => {
      const harness = createHarness();
      harness.open();

      expect(harness.document.listenerCount("keydown")).toBe(1);

      harness.dialog.stop();

      expect(hostOf(harness.document)).toBeUndefined();
      expect(harness.document.listenerCount("keydown")).toBe(0);
      expect(harness.handlers.appStates).toStrictEqual([]);
      expect(harness.handlers.pluginStates).toStrictEqual([]);
      expect(harness.handlers.updateStates).toStrictEqual([]);
      expect(() => {
        harness.open();
      }).toThrow("did not subscribe");
    });
  });
});
