/**
 * A fake page for exercising the serialised vim engine.
 *
 * The engine is serialised source (`../script`) executed in the music window's
 * main world, so the only honest test is to run that exact source — not a
 * re-import of the module. This harness is a hand-rolled document with just the
 * DOM the engine touches: elements with rects, focus/blur, attributes, a body to
 * attach the HUD and hint markers to, and window scrolling.
 *
 * Running the script also proves it is self-contained: a reference to a
 * module-scope value would throw here exactly as it would throw in the page.
 */
import { runInNewContext } from "node:vm";

import { VIM_ENGINE_CONSTANTS } from "../engine";
import { DEFAULT_KEYMAP } from "../keymap";
import { renderVimEngineScript } from "../script";

/** Attribute names the engine marks its own DOM with (see `../engine`). */
const HUD_ATTRIBUTE = "data-lounge-vim-hud";
const MARKER_ATTRIBUTE = "data-lounge-vim-marker";

export interface FakeRect {
  readonly bottom: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly width: number;
}

export interface FakeElement {
  readonly attributes: Map<string, string>;
  readonly children: FakeElement[];
  readonly style: Record<string, string>;
  /** Set to false to model an element the page removed from the document. */
  isConnected: boolean;
  clickCount: number;
  focusCount: number;
  isContentEditable: boolean;
  offsetParent: object | null;
  parent: FakeElement | null;
  /** Where the element sits; `right`/`bottom` are derived, as a browser does. */
  readonly box: { height: number; left: number; top: number; width: number };
  scrollHeight: number;
  selection: { end: number; start: number } | null;
  tagName: string;
  textContent: string;
  value: string;
  append: (child: FakeElement) => void;
  blur: () => void;
  click: () => void;
  focus: () => void;
  getAttribute: (name: string) => string | null;
  getBoundingClientRect: () => FakeRect;
  hasAttribute: (name: string) => boolean;
  remove: () => void;
  setAttribute: (name: string, value: string) => void;
  setSelectionRange: (start: number, end: number) => void;
}

export interface FakeElementOptions {
  /** Extra attributes, as the page markup would carry them. */
  readonly attributes?: Readonly<Record<string, string>>;
  readonly height?: number;
  readonly hidden?: boolean;
  readonly isContentEditable?: boolean;
  readonly left?: number;
  readonly tagName?: string;
  readonly top?: number;
  readonly value?: string;
  readonly width?: number;
}

/** Modifier state for one simulated key press. */
export interface FakeKeyModifiers {
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}

export interface VimHarnessOptions {
  /** What a hint match does; defaults to the engine's own default (`focus`). */
  readonly hintAction?: "click" | "focus";
  /** Viewport height the engine reads for half-page scrolls. */
  readonly innerHeight?: number;
  /** Keymap baked into the install; defaults to the vim defaults. */
  readonly keymap?: Readonly<Record<string, string>>;
  /** Page height `G` scrolls to. */
  readonly scrollHeight?: number;
}

export interface VimHarness {
  /** Total body height `G` targets. */
  readonly bodyScrollHeight: () => number;
  /** Every window scrolling call, in order. */
  readonly scrollCalls: () => readonly { behavior?: string; top?: number }[];
  /** Current scroll offset. */
  readonly scrollY: () => number;
  /** Makes the next scrolling calls throw, to prove the handler never leaks. */
  readonly setScrollingBroken: (broken: boolean) => void;
  /** A new fake element, unattached and visible unless told otherwise. */
  readonly element: (options?: FakeElementOptions) => FakeElement;
  /** Answers `document.querySelectorAll` for one selector. */
  readonly setCandidates: (
    selector: string,
    elements: readonly FakeElement[]
  ) => void;
  /** Focuses an element the way a click would (fires `focusin`). */
  readonly focus: (element: FakeElement) => void;
  /** Presses one key through the capture-phase listener; returns whether it was consumed. */
  readonly press: (key: string, modifiers?: FakeKeyModifiers) => boolean;
  /** Dispatches the window `blur` event. */
  readonly blurWindow: () => void;
  /** The engine's HUD, if it is attached. */
  readonly hud: () => FakeElement | undefined;
  /** The engine's hint markers, in creation order. */
  readonly markers: () => readonly FakeElement[];
  /** Whether the install guard is set on the page window. */
  readonly installed: () => boolean;
  /** Registers a page-side keydown handler on `document`, as the site does. */
  readonly onPageKeydown: (listener: (key: string) => void) => void;
  /** Every key a page-side `document` keydown handler saw, in order. */
  readonly pageKeys: () => readonly string[];
  /** Re-runs the install script in the same page, to prove idempotence. */
  readonly runAgain: () => void;
  /** Runs the teardown the engine registered. */
  readonly teardown: () => void;
}

/** Builds the fake document/window, runs the script, and returns its handles. */
export const runVimEngine = (options: VimHarnessOptions = {}): VimHarness => {
  const listeners = new Map<string, ((event: FakeEvent) => void)[]>();
  const candidates = new Map<string, readonly FakeElement[]>();
  const windowListeners = new Map<string, ((event: FakeEvent) => void)[]>();
  /** Bystander handlers the page registers on `document` (bubble phase). */
  const pageListeners = new Map<string, ((event: FakeEvent) => void)[]>();
  const pageKeys: string[] = [];
  const created: FakeElement[] = [];

  const state: { activeElement: FakeElement | null } = { activeElement: null };
  let scrollY = 0;
  let scrollingBroken = false;
  const scrollCalls: { behavior?: string; top?: number }[] = [];

  interface FakeEvent {
    readonly altKey?: boolean;
    readonly ctrlKey?: boolean;
    readonly key?: string;
    readonly metaKey?: boolean;
    readonly shiftKey?: boolean;
    readonly target?: FakeElement;
    /** Whether a listener called `stopImmediatePropagation`. */
    immediateStopped?: boolean;
    /** Whether the engine called `preventDefault`. */
    defaultPrevented?: boolean;
    readonly preventDefault?: () => void;
    readonly stopImmediatePropagation?: () => void;
    readonly stopPropagation?: () => void;
  }

  const notify = (
    bucket: Map<string, ((event: FakeEvent) => void)[]>,
    type: string,
    event: FakeEvent
  ): void => {
    for (const listener of bucket.get(type) ?? []) {
      if (event.immediateStopped === true) {
        return;
      }
      listener(event);
    }
  };

  const createElement = (
    tagName: string,
    elementOptions: FakeElementOptions = {}
  ): FakeElement => {
    const children: FakeElement[] = [];
    const attributes = new Map<string, string>(
      Object.entries(elementOptions.attributes ?? {})
    );
    const element: FakeElement = {
      append: (child) => {
        child.parent = element;
        children.push(child);
      },
      attributes,
      blur: () => {
        if (state.activeElement !== element) {
          return;
        }
        state.activeElement = null;
        notify(listeners, "focusout", { target: element });
      },
      children,
      // Counted, not simulated: the engine's job is to *press* the element, and
      // what the page does with the click is the page's business.
      click: () => {
        element.clickCount += 1;
      },
      clickCount: 0,
      focus: () => {
        state.activeElement = element;
        element.focusCount += 1;
        notify(listeners, "focusin", { target: element });
      },
      focusCount: 0,
      box: {
        height: elementOptions.height ?? 20,
        left: elementOptions.left ?? 0,
        top: elementOptions.top ?? 0,
        width: elementOptions.width ?? 40,
      },
      getAttribute: (name) => attributes.get(name) ?? null,
      getBoundingClientRect: () => ({
        bottom: element.box.top + element.box.height,
        height: element.box.height,
        left: element.box.left,
        right: element.box.left + element.box.width,
        top: element.box.top,
        width: element.box.width,
      }),
      hasAttribute: (name) => attributes.has(name),
      isConnected: true,
      isContentEditable: elementOptions.isContentEditable === true,
      offsetParent: elementOptions.hidden === true ? null : {},
      parent: null,
      remove: () => {
        const { parent } = element;
        if (parent === null) {
          return;
        }
        const index = parent.children.indexOf(element);
        if (index !== -1) {
          parent.children.splice(index, 1);
        }
        element.parent = null;
      },
      scrollHeight: 0,
      selection: null,
      setAttribute: (name, value) => {
        attributes.set(name, value);
      },
      setSelectionRange: (start, end) => {
        element.selection = { end, start };
      },
      style: {},
      tagName: (elementOptions.tagName ?? tagName).toUpperCase(),
      textContent: "",
      value: elementOptions.value ?? "",
    };
    created.push(element);
    return element;
  };

  const body = createElement("body");
  body.scrollHeight = options.scrollHeight ?? 2000;
  const documentElement = createElement("html");
  documentElement.scrollHeight = body.scrollHeight;

  const document = {
    activeElement: null as FakeElement | null,
    addEventListener: (type: string, listener: (event: FakeEvent) => void) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    body,
    createElement: (tagName: string) => createElement(tagName),
    documentElement,
    querySelectorAll: (selector: string) => candidates.get(selector) ?? [],
    removeEventListener: (
      type: string,
      listener: (event: FakeEvent) => void
    ) => {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((entry) => entry !== listener)
      );
    },
  };

  const windowFake = {
    addEventListener: (type: string, listener: (event: FakeEvent) => void) => {
      windowListeners.set(type, [
        ...(windowListeners.get(type) ?? []),
        listener,
      ]);
    },
    document,
    innerHeight: options.innerHeight ?? 800,
    innerWidth: 1200,
    removeEventListener: (
      type: string,
      listener: (event: FakeEvent) => void
    ) => {
      windowListeners.set(
        type,
        (windowListeners.get(type) ?? []).filter((entry) => entry !== listener)
      );
    },
    scrollBy: (input: { behavior?: string; top?: number }) => {
      if (scrollingBroken) {
        throw new Error("scrolling is broken");
      }
      scrollCalls.push(input);
      scrollY += input.top ?? 0;
    },
    scrollTo: (input: { behavior?: string; top?: number }) => {
      if (scrollingBroken) {
        throw new Error("scrolling is broken");
      }
      scrollCalls.push(input);
      scrollY = input.top ?? 0;
    },
    scrollY: 0,
  };

  // The engine reads `document.activeElement` through the document object, so the
  // two views are kept in step by a getter.
  Object.defineProperty(document, "activeElement", {
    configurable: true,
    get: () => state.activeElement,
  });
  Object.defineProperty(windowFake, "scrollY", {
    configurable: true,
    get: () => scrollY,
  });

  const script = renderVimEngineScript({
    hintAction: options.hintAction,
    keymap: options.keymap ?? DEFAULT_KEYMAP,
  });
  const sandbox = {
    console: { warn: () => null },
    document,
    window: windowFake,
  };
  runInNewContext(script, sandbox);

  const page = windowFake as typeof windowFake & {
    __loungeVimInstalled?: boolean;
    __loungeVimTeardown?: () => void;
  };

  const collectMarkers = (): FakeElement[] =>
    created.filter(
      (element) =>
        element.hasAttribute(MARKER_ATTRIBUTE) && element.parent !== null
    );

  return {
    blurWindow: () => {
      notify(windowListeners, "blur", {});
    },
    bodyScrollHeight: () => body.scrollHeight,
    element: (elementOptions) => createElement("div", elementOptions),
    focus: (element) => {
      element.focus();
    },
    hud: () =>
      created.find(
        (element) =>
          element.hasAttribute(HUD_ATTRIBUTE) && element.parent !== null
      ),
    installed: () => page.__loungeVimInstalled === true,
    markers: collectMarkers,
    /** Registers a page-side keydown handler, as YouTube does, on `document`. */
    onPageKeydown: (listener: (key: string) => void) => {
      pageListeners.set("keydown", [
        ...(pageListeners.get("keydown") ?? []),
        (event) => {
          listener(event.key ?? "");
        },
      ]);
    },
    /** Every key a page-side `document` keydown handler saw, in order. */
    pageKeys: () => pageKeys,
    press: (key, modifiers = {}) => {
      const event: FakeEvent & {
        propagationStopped: boolean;
      } = {
        altKey: modifiers.altKey === true,
        ctrlKey: modifiers.ctrlKey === true,
        defaultPrevented: false,
        immediateStopped: false,
        key,
        metaKey: modifiers.metaKey === true,
        preventDefault: () => {
          event.defaultPrevented = true;
        },
        propagationStopped: false,
        shiftKey: modifiers.shiftKey === true,
        stopImmediatePropagation: () => {
          event.immediateStopped = true;
          event.propagationStopped = true;
        },
        stopPropagation: () => {
          event.propagationStopped = true;
        },
      };
      // The engine listens on `window` in the capture phase: the first node a
      // keydown visits, so nothing downstream can see a stopped key.
      notify(windowListeners, "keydown", event);
      if (!event.propagationStopped) {
        pageKeys.push(key);
        notify(pageListeners, "keydown", event);
      }
      return event.defaultPrevented === true;
    },
    scrollCalls: () => scrollCalls,
    runAgain: () => {
      runInNewContext(script, sandbox);
    },
    scrollY: () => scrollY,
    setCandidates: (selector, elements) => {
      candidates.set(selector, elements);
    },
    setScrollingBroken: (broken) => {
      scrollingBroken = broken;
    },
    teardown: () => {
      page.__loungeVimTeardown?.();
    },
  };
};

/** The selector strings the engine queries, for `setCandidates`. */
export const HINT_SELECTOR = VIM_ENGINE_CONSTANTS.hintSelector;
export const SEARCH_SELECTOR = VIM_ENGINE_CONSTANTS.searchSelector;
export const HINT_LIMIT = VIM_ENGINE_CONSTANTS.hintLimit;
