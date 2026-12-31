/**
 * The page-world installer against a hand-built DOM: shelf matching, selector
 * insertion, shelf replacement, unavailable states and teardown.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { installCountryCharts } from "./runtime";
import type {
  CountryChartsHooks,
  CountryChartsPayload,
  CountryChartsSelectHandle,
} from "./runtime";

interface FakeElement {
  readonly children: FakeElement[];
  readonly classList: { add: (...names: string[]) => void };
  className: string;
  readonly dataset: Record<string, string>;
  hidden: boolean;
  id: string;
  readonly isConnected: boolean;
  readonly nextElementSibling: FakeElement | null;
  parentElement: FakeElement | null;
  textContent: string;
  readonly tagName: string;
  append: (...nodes: FakeElement[]) => void;
  before: (node: FakeElement) => void;
  querySelector: (selector: string) => FakeElement | null;
  querySelectorAll: (selector: string) => FakeElement[];
  remove: () => void;
}

const makeElement = (tagName: string): FakeElement => {
  const element: FakeElement = {
    children: [],
    classList: {
      add: (...names) => {
        const current = new Set(
          element.className.split(/\s+/u).filter(Boolean)
        );
        for (const name of names) {
          current.add(name);
        }
        element.className = [...current].join(" ");
      },
    },
    className: "",
    dataset: {},
    hidden: false,
    id: "",
    get isConnected() {
      return true;
    },
    get nextElementSibling() {
      const parent = element.parentElement;
      if (parent === null) {
        return null;
      }
      const index = parent.children.indexOf(element);
      return index === -1 ? null : (parent.children[index + 1] ?? null);
    },
    parentElement: null,
    tagName: tagName.toLowerCase(),
    textContent: "",
    append: (...nodes) => {
      for (const node of nodes) {
        node.parentElement = element;
        element.children.push(node);
      }
    },
    before: (node) => {
      const parent = element.parentElement;
      if (parent === null) {
        return;
      }
      const index = parent.children.indexOf(element);
      node.parentElement = parent;
      parent.children.splice(index === -1 ? 0 : index, 0, node);
    },
    querySelector: (selector) => findAll(element, selector).at(0) ?? null,
    querySelectorAll: (selector) => findAll(element, selector),
    remove: () => {
      const parent = element.parentElement;
      if (parent === null) {
        return;
      }
      const index = parent.children.indexOf(element);
      if (index !== -1) {
        parent.children.splice(index, 1);
      }
      element.parentElement = null;
    },
  };
  return element;
};

const matchesPart = (element: FakeElement, part: string): boolean => {
  if (part.startsWith("#")) {
    return element.id === part.slice(1);
  }
  if (part.startsWith(".")) {
    return element.className.split(/\s+/u).includes(part.slice(1));
  }
  return element.tagName === part.toLowerCase();
};

const matchesSelector = (element: FakeElement, selector: string): boolean =>
  selector
    .split(",")
    .map((part) => part.trim())
    .some((part) => matchesPart(element, part));

const findAll = (root: FakeElement, selector: string): FakeElement[] => {
  const found: FakeElement[] = [];
  for (const child of root.children) {
    if (matchesSelector(child, selector)) {
      found.push(child);
    }
    found.push(...findAll(child, selector));
  }
  return found;
};

interface FakeShelf {
  readonly element: FakeElement & { data?: unknown };
  readonly group: FakeElement;
  readonly more: FakeElement;
  readonly original: unknown;
  readonly shell: FakeElement;
}

const makeShelf = (title: string, playlistId = "PLorig"): FakeShelf => {
  const element = makeElement(
    "ytmusic-carousel-shelf-renderer"
  ) as FakeElement & {
    data?: unknown;
  };
  const header = makeElement("ytmusic-carousel-shelf-basic-header-renderer");
  const titleEl = makeElement("yt-formatted-string");
  titleEl.className = "title";
  titleEl.textContent = title;
  const group = makeElement("div");
  group.className = "button-group";
  const more = makeElement("div");
  more.id = "more-content-button";
  group.append(more);
  header.append(titleEl, group);
  const shell = makeElement("div");
  shell.className = "ytmusic-shelf";
  shell.append(header);
  element.append(shell);
  const original = {
    contents: [{ musicResponsiveListItemRenderer: { title: "Original" } }],
    header: {
      musicCarouselShelfBasicHeaderRenderer: {
        moreContentButton: {
          buttonRenderer: {
            navigationEndpoint: {
              browseEndpoint: { browseId: `VL${playlistId}` },
            },
          },
        },
        title: {
          runs: [
            {
              navigationEndpoint: {
                browseEndpoint: { browseId: `VL${playlistId}` },
              },
              text: title,
            },
          ],
        },
      },
    },
    itemSize: "COLLECTION_STYLE_ITEM_SIZE_MEDIUM",
  };
  element.data = original;
  return { element, group, more, original, shell };
};

interface SelectRecord {
  readonly handle: CountryChartsSelectHandle;
  readonly options: () => readonly {
    readonly label: string;
    readonly value: string;
  }[];
  readonly trigger: (value: string) => void;
  readonly value: () => string | null;
}

interface Harness {
  readonly calls: {
    readonly action?: unknown;
    readonly pluginId?: unknown;
    readonly value?: unknown;
  }[];
  readonly doc: FakeElement & {
    addEventListener: () => void;
    createElement: (tag: string) => FakeElement;
    removeEventListener: () => void;
  };
  readonly hooks: CountryChartsHooks;
  readonly selects: SelectRecord[];
  readonly shelves: readonly FakeShelf[];
}

const createHarness = (): Harness => {
  const body = makeElement("body");
  const head = makeElement("head");
  const shelves = [
    makeShelf("New albums & singles"),
    makeShelf("Top songs", "PLtop-orig"),
    makeShelf("Trending", "OLAtrend-orig"),
  ];
  for (const shelf of shelves) {
    body.append(shelf.element);
  }
  const doc = Object.assign(makeElement("#document"), {
    addEventListener: () => {},
    body,
    createElement: (tag: string) => makeElement(tag),
    head,
    removeEventListener: () => {},
  });
  doc.append(head, body);
  const selects: SelectRecord[] = [];
  const calls: Harness["calls"] = [];
  const hooks: CountryChartsHooks = {
    createSelect: (_document, _options) => {
      const root = makeElement("ui-select");
      let value: string | null = null;
      let handler: ((next: string | null) => void) | null = null;
      let configured: readonly {
        readonly label: string;
        readonly value: string;
      }[] = [];
      const handle: CountryChartsSelectHandle = {
        getValue: () => value,
        onValue: (next) => {
          handler = next;
          return () => {};
        },
        // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the fake element mirrors the minimal DOM surface the runtime touches.
        root: root as unknown as HTMLElement,
        setOptions: (options) => {
          configured = options;
        },
        setValue: (next) => {
          value = next;
        },
      };
      selects.push({
        handle,
        options: () => configured,
        trigger: (next) => {
          value = next;
          handler?.(next);
        },
        value: () => value,
      });
      return handle;
    },
    selectors: {
      events: { navigateFinish: "yt-navigate-finish" },
      explore: {
        headerButtonGroupSelector: ".button-group",
        headerSelector: "ytmusic-carousel-shelf-basic-header-renderer",
        headerTitleSelector: ".title",
        moreContentButtonSelector: "#more-content-button",
        shelfSelector: "ytmusic-carousel-shelf-renderer",
      },
    },
  };

  class FakeMutationObserver {
    observed = false;
    disconnect(): void {
      this.observed = false;
    }
    observe(): void {
      this.observed = true;
    }
  }

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: doc,
  });
  Object.defineProperty(globalThis, "MutationObserver", {
    configurable: true,
    value: FakeMutationObserver,
  });
  Object.defineProperty(globalThis, "lounge", {
    configurable: true,
    value: {
      invoke: (_channel: string, payload: unknown) => {
        calls.push(payload as Harness["calls"][number]);
        return Promise.resolve();
      },
    },
  });

  return { calls, doc, hooks, selects, shelves };
};

const clearGlobals = (): void => {
  Reflect.deleteProperty(globalThis, "__loungeCountryCharts");
  Reflect.deleteProperty(globalThis, "document");
  Reflect.deleteProperty(globalThis, "MutationObserver");
  Reflect.deleteProperty(globalThis, "lounge");
};

const payloadFor = (
  country: string,
  overrides: Partial<CountryChartsPayload> = {}
): CountryChartsPayload => ({
  country,
  options: [
    { label: "Global", value: "ZZ" },
    { label: "Japan", value: "JP" },
  ],
  ...overrides,
});

const row = (title: string) => ({
  musicResponsiveListItemRenderer: {
    flexColumns: [
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: { runs: [{ text: title }] },
        },
      },
    ],
  },
});

describe("country-charts page runtime", () => {
  beforeEach(() => {
    clearGlobals();
  });

  afterEach(() => {
    const state = (
      globalThis as { __loungeCountryCharts?: { teardown: () => void } }
    ).__loungeCountryCharts;
    state?.teardown();
    clearGlobals();
  });

  it("injects a defaulted selector before More on Top songs and Trending only", () => {
    const harness = createHarness();

    installCountryCharts(payloadFor(""), harness.hooks);

    expect(harness.selects).toHaveLength(2);
    expect(harness.selects[0]?.value()).toBe("__default__");
    expect(harness.selects[0]?.options()[0]).toStrictEqual({
      label: "Default (your region)",
      value: "__default__",
    });
    expect(
      harness.shelves[0]?.element.querySelector(".lounge-country-select-host")
    ).toBeNull();

    const styleText =
      harness.doc.querySelector("#lounge-country-charts-style")?.textContent ??
      "";

    expect(styleText).toContain(".lounge-country-empty{");

    expect(styleText).not.toContain("\\n");

    for (const shelf of harness.shelves.slice(1)) {
      const host = shelf.element.querySelector(".lounge-country-select-host");

      expect(host?.parentElement).toBe(shelf.group);
      expect(host?.nextElementSibling).toBe(shelf.more);
      expect(shelf.element.data).toBe(shelf.original);
    }
  });

  it("switches both shelves, their links and rows for a selected country", () => {
    const harness = createHarness();

    installCountryCharts(
      payloadFor("JP", {
        topSongs: { items: [row("Top JP")], playlistId: "PLjp-top" },
        trending: { items: [row("Trending JP")], playlistId: "OLAjp-trend" },
      }),
      harness.hooks
    );

    const [, top, trending] = harness.shelves;
    if (top === undefined || trending === undefined) {
      throw new Error("missing shelves");
    }
    const topData = top.element.data as {
      contents: unknown[];
      header: {
        musicCarouselShelfBasicHeaderRenderer: {
          moreContentButton: {
            buttonRenderer: {
              navigationEndpoint: { browseEndpoint: { browseId: string } };
            };
          };
          title: {
            runs: {
              navigationEndpoint?: { browseEndpoint: { browseId: string } };
              text: string;
            }[];
          };
        };
      };
    };

    expect(topData.contents).toStrictEqual([row("Top JP")]);
    expect(
      topData.header.musicCarouselShelfBasicHeaderRenderer.moreContentButton
        .buttonRenderer.navigationEndpoint.browseEndpoint.browseId
    ).toBe("VLPLjp-top");
    expect(
      topData.header.musicCarouselShelfBasicHeaderRenderer.title.runs[0]
        ?.navigationEndpoint?.browseEndpoint.browseId
    ).toBe("VLPLjp-top");
    expect(top.more.hidden).toBe(false);
    expect(
      (trending.element.data as { contents: unknown[] }).contents
    ).toStrictEqual([row("Trending JP")]);
    expect(harness.selects.every((select) => select.value() === "JP")).toBe(
      true
    );
  });

  it("hides More and shows the message for an unavailable shelf while the other switches", () => {
    const harness = createHarness();

    installCountryCharts(
      payloadFor("ZZ", {
        topSongs: { items: [row("Top Global")], playlistId: "PLglobal" },
        trending: {
          items: [],
          unavailableMessage: "Trending not available for this country.",
        },
      }),
      harness.hooks
    );

    const [, top, trending] = harness.shelves;
    if (top === undefined || trending === undefined) {
      throw new Error("missing shelves");
    }

    expect(
      (trending.element.data as { contents: unknown[] }).contents
    ).toStrictEqual([]);
    expect(trending.more.hidden).toBe(true);
    expect(
      trending.shell.querySelector(".lounge-country-empty")?.textContent
    ).toBe("Trending not available for this country.");
    expect(
      (top.element.data as { contents: unknown[] }).contents
    ).toStrictEqual([row("Top Global")]);
    expect(top.more.hidden).toBe(false);
  });

  it("sends the chosen country through the bridge and syncs both selectors", () => {
    const harness = createHarness();

    installCountryCharts(payloadFor(""), harness.hooks);

    harness.selects[0]?.trigger("JP");

    expect(harness.calls.at(-1)).toStrictEqual({
      action: "select-country",
      pluginId: "country-charts",
      value: "JP",
    });
    expect(harness.selects.map((select) => select.value())).toStrictEqual([
      "JP",
      "JP",
    ]);

    harness.selects[1]?.trigger("__default__");

    expect(harness.calls.at(-1)).toStrictEqual({
      action: "select-country",
      pluginId: "country-charts",
      value: "",
    });
    expect(harness.selects.map((select) => select.value())).toStrictEqual([
      "__default__",
      "__default__",
    ]);
  });

  it("restores the original shelves and removes its controls on teardown", () => {
    const harness = createHarness();

    installCountryCharts(
      payloadFor("JP", {
        topSongs: { items: [row("Top JP")], playlistId: "PLjp" },
        trending: { items: [], unavailableMessage: "Unavailable" },
      }),
      harness.hooks
    );

    (
      globalThis as { __loungeCountryCharts?: { teardown: () => void } }
    ).__loungeCountryCharts?.teardown();

    expect(harness.shelves[1]?.element.data).toBe(harness.shelves[1]?.original);
    expect(harness.shelves[2]?.element.data).toBe(harness.shelves[2]?.original);
    expect(harness.shelves[2]?.more.hidden).toBe(false);
    expect(
      harness.doc.querySelectorAll(".lounge-country-select-host")
    ).toHaveLength(0);
    expect(harness.doc.querySelectorAll(".lounge-country-empty")).toHaveLength(
      0
    );
    expect(
      (globalThis as { __loungeCountryCharts?: unknown }).__loungeCountryCharts
    ).toBeUndefined();
  });
});
