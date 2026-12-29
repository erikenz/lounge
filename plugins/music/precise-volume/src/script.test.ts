import { createContext, runInContext } from "node:vm";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  renderPreciseVolumeScript,
  renderPreciseVolumeTeardownScript,
} from "./script";

type Listener = (event: { target: unknown; type: string }) => void;

interface FakeStyle {
  accentColor?: string;
  cssText?: string;
  fontVariantNumeric?: string;
  opacity?: string;
  width?: string;
}

class FakeElement {
  readonly tagName: string;
  id = "";
  className = "";
  textContent = "";
  style: FakeStyle = {};
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  type = "";
  min = "";
  max = "";
  step = "";
  value: unknown;
  immediateValue: unknown;
  readonly #listeners = new Map<string, Listener[]>();

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  addEventListener(type: string, handler: Listener): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(handler);
    this.#listeners.set(type, list);
  }

  removeEventListener(type: string, handler: Listener): void {
    this.#listeners.set(
      type,
      (this.#listeners.get(type) ?? []).filter((entry) => entry !== handler)
    );
  }

  listenerCount(type: string): number {
    return (this.#listeners.get(type) ?? []).length;
  }

  fire(type: string): void {
    for (const handler of this.#listeners.get(type) ?? []) {
      handler({ target: this, type });
    }
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  appendChild(node: FakeElement): FakeElement {
    this.append(node);
    return node;
  }

  remove(): void {
    if (this.parent === null) {
      return;
    }
    const index = this.parent.children.indexOf(this);
    if (index !== -1) {
      this.parent.children.splice(index, 1);
    }
    this.parent = null;
  }
}

/** A paper-slider stand-in: numeric value/immediateValue fire Polymer events. */
const createSlider = (initial: number, max = 100): FakeElement => {
  const slider = new FakeElement("tp-yt-paper-slider");
  let value = initial;
  let immediate = initial;
  Object.defineProperties(slider, {
    immediateValue: {
      configurable: true,
      enumerable: true,
      get: () => immediate,
      set: (next: unknown) => {
        if (typeof next !== "number" || next === immediate) {
          return;
        }
        immediate = next;
        slider.fire("immediate-value-change");
      },
    },
    max: { configurable: true, enumerable: true, value: max, writable: true },
    min: { configurable: true, enumerable: true, value: 0, writable: true },
    step: { configurable: true, enumerable: true, value: 1, writable: true },
    value: {
      configurable: true,
      enumerable: true,
      get: () => value,
      set: (next: unknown) => {
        if (typeof next !== "number" || next === value) {
          return;
        }
        value = next;
        slider.fire("value-change");
      },
    },
  });
  return slider;
};

interface DocumentListener {
  readonly capture: boolean;
  readonly handler: Listener;
  readonly type: string;
}

const createFakeDocument = (initialSlider: FakeElement | null) => {
  const state = { slider: initialSlider };
  const body = new FakeElement("body");
  const video = { tagName: "VIDEO", volume: 0.04 };
  const documentListeners: DocumentListener[] = [];

  return {
    addEventListener(
      type: string,
      handler: Listener,
      options?: boolean | { capture?: boolean }
    ): void {
      const capture =
        options === true ||
        (typeof options === "object" && options?.capture === true);
      documentListeners.push({ capture, handler, type });
    },
    body,
    captureListenerCount(type: string): number {
      return documentListeners.filter(
        (entry) => entry.type === type && entry.capture
      ).length;
    },
    createElement(tag: string): FakeElement {
      return new FakeElement(tag);
    },
    fireCapture(type: string, target: unknown): void {
      for (const entry of documentListeners) {
        if (entry.type === type && entry.capture) {
          entry.handler({ target, type });
        }
      }
    },
    get slider(): FakeElement | null {
      return state.slider;
    },
    set slider(next: FakeElement | null) {
      state.slider = next;
    },
    querySelector(
      selector: string
    ): FakeElement | { tagName: string; volume: number } | null {
      if (selector === "video") {
        return video;
      }
      return state.slider;
    },
    removeEventListener(type: string, handler: Listener): void {
      const remaining = documentListeners.filter(
        (entry) => entry.type !== type || entry.handler !== handler
      );
      documentListeners.splice(0, documentListeners.length, ...remaining);
    },
    video,
  };
};

type FakeDocument = ReturnType<typeof createFakeDocument>;
type Invoke = (channel: string, command: unknown) => unknown;

const runScript = (step: number, doc: FakeDocument) => {
  const invoke = vi.fn<Invoke>();
  const context = createContext({
    clearInterval,
    clearTimeout,
    document: doc,
    lounge: { invoke },
    setInterval,
    setTimeout,
  });
  runInContext(renderPreciseVolumeScript(step), context);
  return { context, invoke };
};

const findById = (doc: FakeDocument, id: string): FakeElement | undefined =>
  doc.body.children.find((child) => child.id === id);

describe("precise-volume page script", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("snaps YouTube's slider before its handler reads it, without set-volume", () => {
    const slider = createSlider(83);
    const doc = createFakeDocument(slider);
    const applied: number[] = [];
    slider.addEventListener("change", () => {
      applied.push(Number(slider.value));
    });
    const { invoke } = runScript(0.05, doc);

    doc.fireCapture("change", slider);
    slider.fire("change");

    expect(slider.value).toBe(85);
    expect(slider.immediateValue).toBe(85);
    expect(applied).toStrictEqual([85]);
    expect(invoke).not.toHaveBeenCalled();
    expect(findById(doc, "lounge-precise-volume-readout")?.textContent).toBe(
      "85%"
    );
  });

  it("shows the slider percentage and ignores the video's normalised volume", () => {
    const slider = createSlider(50);
    const doc = createFakeDocument(slider);
    doc.video.volume = 0.04;
    runScript(0.01, doc);
    const readout = findById(doc, "lounge-precise-volume-readout");

    slider.value = 19;

    expect(readout?.textContent).toBe("19%");
    expect(readout?.style.opacity).toBe("1");

    doc.fireCapture("volumechange", doc.video);

    expect(readout?.textContent).toBe("19%");

    vi.advanceTimersByTime(1400);

    expect(readout?.style.opacity).toBe("0");
  });

  it("keeps the replacement slider and its set-volume path when YouTube's is absent", () => {
    const doc = createFakeDocument(null);
    doc.video.volume = 0.3;
    const { invoke } = runScript(0.05, doc);
    const fallback = findById(doc, "lounge-precise-volume-fallback");
    const slider = fallback?.children.find(
      (child) => child.tagName === "INPUT"
    );
    const label = fallback?.children.find((child) => child.tagName === "SPAN");

    expect(slider?.step).toBe("0.05");
    expect(slider?.value).toBe("0.3");
    expect(label?.textContent).toBe("30%");

    if (slider === undefined) {
      throw new Error("expected a fallback slider");
    }
    slider.value = "0.42";
    slider.fire("input");

    expect(label?.textContent).toBe("42%");

    slider.fire("change");

    expect(slider.value).toBe("0.4");
    expect(label?.textContent).toBe("40%");
    expect(invoke).toHaveBeenCalledWith("plugin-command", {
      action: "set-volume",
      pluginId: "precise-volume",
      value: 0.4,
    });

    doc.video.volume = 0.7;
    doc.fireCapture("volumechange", doc.video);

    expect(slider.value).toBe("0.7");
    expect(label?.textContent).toBe("70%");
    expect(findById(doc, "lounge-precise-volume-readout")?.textContent).toBe(
      "70%"
    );
  });

  it("switches from the fallback to YouTube's slider once it appears", () => {
    const doc = createFakeDocument(null);
    const { invoke } = runScript(0.01, doc);

    expect(findById(doc, "lounge-precise-volume-fallback")).toBeDefined();

    const slider = createSlider(40);
    doc.slider = slider;
    vi.advanceTimersByTime(500);

    expect(findById(doc, "lounge-precise-volume-fallback")).toBeUndefined();

    doc.fireCapture("change", slider);
    slider.fire("change");

    expect(slider.value).toBe(40);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("removes its readout and listeners on teardown", () => {
    const slider = createSlider(50);
    const doc = createFakeDocument(slider);
    const { context } = runScript(0.01, doc);

    expect(findById(doc, "lounge-precise-volume-readout")).toBeDefined();
    expect(doc.captureListenerCount("change")).toBe(1);
    expect(doc.captureListenerCount("volumechange")).toBe(1);
    expect(slider.listenerCount("value-change")).toBe(1);
    expect(slider.listenerCount("immediate-value-change")).toBe(1);

    runInContext(renderPreciseVolumeTeardownScript(), context);

    expect(findById(doc, "lounge-precise-volume-readout")).toBeUndefined();
    expect(doc.captureListenerCount("change")).toBe(0);
    expect(doc.captureListenerCount("volumechange")).toBe(0);
    expect(slider.listenerCount("value-change")).toBe(0);
    expect(slider.listenerCount("immediate-value-change")).toBe(0);
  });
});
