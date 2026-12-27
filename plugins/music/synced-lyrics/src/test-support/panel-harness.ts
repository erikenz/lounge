/**
 * A fake overlay document for exercising the panel script.
 *
 * The panel is a `data:` page whose program is serialised source (see
 * `../panel`), so the only honest test is to run that exact source — not a
 * re-import of the module. This harness is a hand-rolled document with just the
 * DOM the panel touches: four looked-up elements, class lists, row creation,
 * `scrollIntoView`, `sessionStorage` and `fetch`. No jsdom, no browser, no
 * network.
 *
 * Running the script is also what proves it is self-contained: a reference to a
 * module-scope constant would throw here the way it would throw in the overlay.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { runInNewContext } from "node:vm";

import type { PanelSnapshot } from "../panel-runtime";

export interface FakeClassList {
  readonly add: (name: string) => void;
  readonly contains: (name: string) => boolean;
  readonly remove: (name: string) => void;
}

/** The slice of `CSSStyleDeclaration` the panel uses. */
interface FakeStyle {
  readonly get: (name: string) => string | undefined;
  readonly setProperty: (name: string, value: string) => void;
}

export interface FakeElement {
  readonly children: FakeElement[];
  readonly classList: FakeClassList;
  className: string;
  /** How many times the panel asked this row to scroll into view. */
  scrollCount: number;
  readonly style: FakeStyle;
  readonly tagName: string;
  textContent: string;
  readonly append: (child: FakeElement) => void;
  readonly replaceChildren: () => void;
  readonly scrollIntoView: () => void;
}

const createElement = (tagName: string): FakeElement => {
  const classes = new Set<string>();
  const children: FakeElement[] = [];
  const properties = new Map<string, string>();
  const syncClassName = (): void => {
    // The panel sets `className` directly too; only the class set matters here.
    element.className = [...classes].join(" ");
  };
  const element: FakeElement = {
    append: (child) => {
      children.push(child);
    },
    children,
    classList: {
      add: (name) => {
        classes.add(name);
        syncClassName();
      },
      contains: (name) => classes.has(name),
      remove: (name) => {
        classes.delete(name);
        syncClassName();
      },
    },
    className: "",
    replaceChildren: () => {
      children.length = 0;
    },
    scrollCount: 0,
    scrollIntoView: () => {
      element.scrollCount += 1;
    },
    style: {
      get: (name) => properties.get(name),
      setProperty: (name, value) => {
        properties.set(name, value);
      },
    },
    tagName,
    textContent: "",
  };
  return element;
};

/** Element ids the panel document ships; anything else is a binding bug. */
const PANEL_ELEMENT_IDS = ["lines", "status", "subtitle", "title"] as const;

export interface PanelHarnessOptions {
  /** Answers one translation request with a parsed response body. */
  readonly fetch?: (url: string) => Promise<unknown>;
}

export interface PanelHarness {
  /** URLs the panel fetched, in call order. */
  readonly fetchCalls: readonly string[];
  /** Fetch requests the panel made, in call order. */
  readonly fetchRequests: readonly {
    readonly body?: string;
    readonly method?: string;
    readonly url: string;
  }[];
  /** The scrollable lyric list. */
  readonly list: FakeElement;
  /** A CSS custom property set on the lyric list, e.g. `--lyrics-font-size`. */
  readonly listStyle: (name: string) => string | undefined;
  /** The translation under each row, `null` where there is none. */
  readonly translationTexts: () => readonly (string | null)[];
  /** The lyric text of each row: what the listener reads first. */
  readonly lyricsTexts: () => readonly string[];
  /** Pushes one snapshot and lets the panel's async work settle. */
  readonly push: (snapshot: PanelSnapshot) => Promise<void>;
  /** The rendered rows. */
  readonly rows: () => readonly FakeElement[];
  /** The status line's text. */
  readonly status: () => string;
  /** The header the panel renders for the current track. */
  readonly texts: () => { readonly subtitle: string; readonly title: string };
}

/** The text of one named child block, or `null` when the row does not have it. */
const childText = (row: FakeElement, className: string): string | null => {
  const child = row.children.find((element) => element.className === className);
  return child === undefined ? null : child.textContent;
};

/**
 * Runs one serialised panel script against a fake document.
 *
 * `fetch` defaults to "never answers usefully": a test that does not care about
 * translation should see no request at all.
 */
export const runPanelScript = (
  script: string,
  options: PanelHarnessOptions = {}
): PanelHarness => {
  const elements = new Map<string, FakeElement>(
    PANEL_ELEMENT_IDS.map((id) => [id, createElement("div")])
  );
  const storage = new Map<string, string>();
  const fetchCalls: string[] = [];
  const fetchRequests: { body?: string; method?: string; url: string }[] = [];
  const handlers: ((payload: PanelSnapshot) => void)[] = [];

  const sandbox = {
    URL,
    URLSearchParams,
    document: {
      createElement,
      querySelector: (selector: string) =>
        elements.get(selector.replace("#", "")) ?? null,
    },
    fetch: (
      input: unknown,
      init?: { readonly body?: string; readonly method?: string }
    ) => {
      const url = String(input);
      fetchCalls.push(url);
      fetchRequests.push({ body: init?.body, method: init?.method, url });
      return Promise.resolve({
        json: () => Promise.resolve(options.fetch?.(url) ?? null),
        ok: true,
        status: 200,
      });
    },
    lounge: {
      subscribe: (
        _channel: string,
        onEvent: (payload: PanelSnapshot) => void
      ) => {
        handlers.push(onEvent);
        // eslint-disable-next-line unicorn/no-useless-undefined -- a disposer.
        return () => undefined;
      },
    },
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    },
    setTimeout,
    window: {
      sessionStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
      },
    },
  };

  runInNewContext(script, sandbox);

  const list = elements.get("lines");
  const statusElement = elements.get("status");
  const titleElement = elements.get("title");
  const subtitleElement = elements.get("subtitle");

  if (
    list === undefined ||
    statusElement === undefined ||
    titleElement === undefined ||
    subtitleElement === undefined
  ) {
    throw new Error("the harness is missing a panel element");
  }

  return {
    fetchCalls,
    fetchRequests,
    list,
    listStyle: (name) => list.style.get(name),
    translationTexts: () =>
      list.children.map((row) => childText(row, "translation")),
    lyricsTexts: () =>
      list.children.map((row) => childText(row, "lyrics") ?? ""),
    push: async (snapshot) => {
      for (const handler of handlers) {
        handler(snapshot);
      }
      // One macrotask turn: enough for the translation request's microtasks.
      await sleep(0);
    },
    rows: () => list.children,
    status: () => statusElement.textContent,
    texts: () => ({
      subtitle: subtitleElement.textContent,
      title: titleElement.textContent,
    }),
  };
};
