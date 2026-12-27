// oxlint-disable max-classes-per-file -- inline fake DOM classes are test doubles, not production types.
// oxlint-disable typescript/no-extraneous-class -- empty classes stand in for browser constructors in the fake DOM.
// oxlint-disable class-methods-use-this -- fake MutationObserver methods need no instance state.
// oxlint-disable anti-slop/no-unsafe-dictionary-type -- the fake browser window is an untyped global stand-in.
import { setTimeout as delay } from "node:timers/promises";
import vm from "node:vm";

import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describe, expect, it } from "vitest";

import { readPageStrings } from "../strings";
import {
  renderWatchLaterScript,
  renderWatchLaterTeardownScript,
} from "./script";

const engineConfig = {
  dimSaved: true,
  enhancePage: true,
  savedOpacity: 0.7,
  showHoverButton: true,
};

const fakeUi = (
  document: {
    createElement: (tag: string) => Record<string, unknown>;
  },
  onSelectOptions?: (
    options: readonly { label: string; value: string }[]
  ) => void
): Record<string, unknown> => {
  const element = (tag: string): Record<string, unknown> => {
    const node = document.createElement(tag);
    return {
      ...node,
      addEventListener: () => null,
      append: () => null,
      classList: { add: () => null, remove: () => null, toggle: () => null },
      dataset: {},
      getBoundingClientRect: () => ({
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        top: 0,
        width: 0,
      }),
      remove: () => null,
      replaceChildren: () => null,
      setAttribute: () => null,
    };
  };
  return {
    createButton: () => {
      const button = element("button");
      const root = element("ui-button");
      return {
        button,
        onAction: () => () => null,
        root,
        setDisabled: () => null,
      };
    },
    createInput: () => {
      let value = "";
      const root = element("ui-input-group");
      const input = element("input");
      return {
        getValue: () => value,
        input,
        onValue: () => () => null,
        root,
        setDisabled: () => null,
        setValue: (next: string) => {
          value = next;
        },
      };
    },
    createSelect: () => {
      let value: string | null = null;
      const root = element("ui-select");
      const trigger = element("button");
      return {
        getValue: () => value,
        onValue: () => () => null,
        root,
        setDisabled: () => null,
        setOptions: (options: readonly { label: string; value: string }[]) => {
          onSelectOptions?.(options);
        },
        setValue: (next: string | null) => {
          value = next;
        },
        trigger,
      };
    },
    styles: ".mock-lounge-ui {}",
  };
};

describe("watch-later page script", () => {
  it("serialises the engine and its localized strings self-contained", () => {
    const script = renderWatchLaterScript(engineConfig, readPageStrings());

    expect(script).toContain("__loungeWatchLaterTeardown");
    expect(script).toContain('"savedOpacity":0.7');
    expect(script).toContain("Save to Watch Later");
    expect(script).toContain("lounge-wl-toolbar");
    expect(script).toContain("plugin-page-request");
    expect(() => new vm.Script(script)).not.toThrow();
  });

  it("installs and tears down against a minimal fake page without module scope", () => {
    const listeners: string[] = [];
    const appended: unknown[] = [];
    const makeElement = (tagName: string) => ({
      addEventListener: () => null,
      append: (...children: unknown[]) => {
        appended.push(...children);
      },
      classList: { add: () => null, remove: () => null, toggle: () => null },
      dataset: {},
      getBoundingClientRect: () => ({
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        top: 0,
        width: 0,
      }),
      id: "",
      remove: () => null,
      setAttribute: () => null,
      style: { removeProperty: () => null, setProperty: () => null },
      tagName: tagName.toUpperCase(),
      textContent: "",
    });
    const elements: ReturnType<typeof makeElement>[] = [];
    const documentElement = {
      append: (...children: unknown[]) => appended.push(...children),
      style: { removeProperty: () => null, setProperty: () => null },
    };
    const fakeDocument = {
      addEventListener: (type: string) => {
        listeners.push(type);
      },
      body: {
        append: (...children: unknown[]) => appended.push(...children),
      },
      createElement: (tag: string) => {
        const element = makeElement(tag);
        elements.push(element);
        return element;
      },
      documentElement,
      elementsFromPoint: () => [],
      head: { append: (...children: unknown[]) => appended.push(...children) },
      location: {
        href: "https://www.youtube.com/",
        origin: "https://www.youtube.com",
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      removeEventListener: () => null,
    };
    const fakeWindow: Record<string, unknown> = {
      addEventListener: (type: string) => {
        listeners.push(type);
      },
      clearTimeout,
      document: fakeDocument,
      location: fakeDocument.location,
      lounge: {
        invoke: (channel: string, payload: { method?: string }) => {
          expect(channel).toBe("plugin-page-request");

          if (payload.method === "state") {
            return Promise.resolve({
              accounts: [],
              activeAccountId: null,
              needsAuth: false,
              syncing: false,
              totalEntries: 0,
            });
          }
          if (payload.method === "membership") {
            return Promise.resolve([]);
          }
          if (payload.method === "query") {
            return Promise.resolve([]);
          }
          return Promise.resolve(null);
        },
        subscribe: (_channel: string, handler: (message: unknown) => void) => {
          fakeWindow.eventHandler = handler;
          return () => null;
        },
      },
      MutationObserver: class {
        disconnect = () => null;
        observe = () => null;
      },
      loungeUi: fakeUi(fakeDocument),
      removeEventListener: () => null,
      requestAnimationFrame: () => 1,
      setTimeout,
    };
    fakeWindow.window = fakeWindow;
    const script = renderWatchLaterScript(engineConfig, readPageStrings());
    vm.runInNewContext(script, {
      clearTimeout,
      console,
      CustomEvent: class {},
      document: fakeDocument,
      Event: class {},
      HTMLButtonElement: class {},
      HTMLElement: class {},
      HTMLInputElement: class {},
      HTMLSelectElement: class {},
      HTMLTextAreaElement: class {},
      MutationObserver: class {
        disconnect = () => null;
        observe = () => null;
      },
      navigator: {},
      requestAnimationFrame: () => 1,
      setTimeout,
      URL,
      window: fakeWindow,
    });

    expect(fakeWindow.__loungeWatchLaterTeardown).toBeTypeOf("function");

    const teardown = renderWatchLaterTeardownScript();
    vm.runInNewContext(teardown, { window: fakeWindow });

    expect(fakeWindow.__loungeWatchLaterTeardown).toBeUndefined();
    expect(listeners).toContain(YOUTUBE_SELECTORS.events.navigateFinish);
  });
});

describe("watch-later toolbar data loading", () => {
  it("sends a JSON-safe query payload and renders the local index on the WL page", async () => {
    const listeners: string[] = [];
    const created: Record<string, unknown>[] = [];
    const selectOptions: { label: string; value: string }[][] = [];
    const invokePayloads: { method?: string; params?: unknown }[] = [];
    const hasUndefined = (value: unknown): boolean => {
      if (value === undefined) {
        return true;
      }
      if (value === null || typeof value !== "object") {
        return false;
      }
      return Object.values(value).some((entry) => hasUndefined(entry));
    };
    const makeElement = (tagName: string) => {
      const element: Record<string, unknown> = {
        addEventListener: () => null,
        append: () => null,
        classList: { add: () => null, remove: () => null, toggle: () => null },
        className: "",
        dataset: {},
        getAttribute: () => null,
        getBoundingClientRect: () => ({
          bottom: 0,
          height: 0,
          left: 0,
          right: 0,
          top: 0,
          width: 0,
        }),
        id: "",
        remove: () => null,
        replaceChildren: () => null,
        setAttribute: () => null,
        style: { removeProperty: () => null, setProperty: () => null },
        tagName: tagName.toUpperCase(),
        textContent: "",
        value: "",
      };
      created.push(element);
      return element;
    };
    const chip = makeElement("div");
    chip.getBoundingClientRect = () => ({
      bottom: 50,
      height: 40,
      left: 0,
      right: 100,
      top: 10,
      width: 100,
    });
    chip.closest = () => null;
    const parent = {
      insertBefore: () => null,
    };
    chip.parentElement = parent;
    const documentElement = {
      append: () => null,
      style: { removeProperty: () => null, setProperty: () => null },
    };
    const fakeDocument = {
      addEventListener: (type: string) => {
        listeners.push(type);
      },
      body: { append: () => null },
      createElement: (tag: string) => makeElement(tag),
      documentElement,
      elementsFromPoint: () => [],
      head: { append: () => null },
      location: {
        href: "https://www.youtube.com/playlist?list=WL",
        origin: "https://www.youtube.com",
      },
      querySelector: () => null,
      querySelectorAll: (selector: string) =>
        selector.includes("sort-filter") ? [chip] : [],
      removeEventListener: () => null,
    };
    const fakeWindow: Record<string, unknown> = {
      addEventListener: (type: string) => {
        listeners.push(type);
      },
      clearTimeout,
      document: fakeDocument,
      location: fakeDocument.location,
      lounge: {
        invoke: (
          channel: string,
          payload: { method?: string; params?: unknown }
        ) => {
          expect(channel).toBe("plugin-page-request");

          if (hasUndefined(payload)) {
            return Promise.reject(new Error("Payload failed validation."));
          }
          invokePayloads.push(payload);
          if (payload.method === "state") {
            return Promise.resolve({
              accounts: [],
              activeAccountId: "@erikenz",
              expectedTotal: 4051,
              lastSync: { items: 3940, pages: 40, status: "ok" },
              needsAuth: false,
              syncing: false,
              totalEntries: 3940,
            });
          }
          if (payload.method === "membership") {
            return Promise.resolve([]);
          }
          if (payload.method === "query") {
            return Promise.resolve([
              {
                bucket: "unwatched",
                channelTitle: "Aperture",
                durationSeconds: 772,
                isLive: false,
                position: 1,
                progressSource: "none",
                ratio: 0,
                videoId: "EFkyxzJtiv4",
              },
            ]);
          }
          return Promise.resolve(null);
        },
        subscribe: (_channel: string, handler: (message: unknown) => void) => {
          fakeWindow.eventHandler = handler;
          return () => null;
        },
      },
      MutationObserver: class {
        disconnect = () => null;
        observe = () => null;
      },
      loungeUi: fakeUi(fakeDocument, (options) => {
        selectOptions.push([...options]);
      }),
      removeEventListener: () => null,
      requestAnimationFrame: () => 1,
      setTimeout,
    };
    fakeWindow.window = fakeWindow;
    const script = renderWatchLaterScript(engineConfig, readPageStrings());
    vm.runInNewContext(script, {
      clearTimeout,
      console,
      CustomEvent: class {},
      document: fakeDocument,
      Event: class {},
      HTMLButtonElement: class {},
      HTMLElement: class {},
      HTMLInputElement: class {},
      HTMLSelectElement: class {},
      HTMLTextAreaElement: class {},
      MutationObserver: class {
        disconnect = () => null;
        observe = () => null;
      },
      navigator: {},
      requestAnimationFrame: () => 1,
      setTimeout,
      URL,
      window: fakeWindow,
    });
    await delay(0);

    const queryPayload = invokePayloads.find(
      (payload) => payload.method === "query"
    );

    expect(structuredClone(queryPayload?.params)).toStrictEqual({
      limit: 5000,
    });

    const status = created.find(
      (element) => element.className === "lounge-wl-status"
    );

    expect(status?.textContent).toBe("3940 of 4051 mirrored");
    expect(structuredClone(selectOptions.at(-1))).toStrictEqual([
      { label: "All (1)", value: "all" },
      { label: "Continue watching (0)", value: "in-progress" },
      { label: "Watched (0)", value: "watched" },
      { label: "Unwatched (1)", value: "unwatched" },
    ]);

    const teardown = renderWatchLaterTeardownScript();
    vm.runInNewContext(teardown, { window: fakeWindow });
  });
});
