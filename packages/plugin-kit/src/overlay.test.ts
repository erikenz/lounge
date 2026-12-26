import { describe, expect, it } from "vitest";

import {
  createOverlayService,
  createOverlayWindowFactory,
  toOverlayDataUrl,
} from "./overlay";
import { createFakeOverlayFactory } from "./test-support/fake-overlay";

const options = { height: 200, width: 320 } as const;

const createService = () => {
  const fake = createFakeOverlayFactory();
  return {
    fake,
    service: createOverlayService(createOverlayWindowFactory(fake.factory)),
  };
};

describe("overlay window factory", () => {
  it("creates a small, frameless, always-on-top, transparent, non-resizable window", () => {
    const { fake, service } = createService();
    service.create("editor", "panel", options);

    const [window] = fake.windows();

    expect(window?.options).toStrictEqual({
      alwaysOnTop: true,
      autoHideMenuBar: true,
      frame: false,
      height: 200,
      resizable: false,
      show: false,
      skipTaskbar: true,
      transparent: true,
      width: 320,
    });
  });

  it("denies popups opened from overlay content", () => {
    const { fake, service } = createService();
    service.create("editor", "panel", options);

    expect(fake.windows()[0]?.popupAction()).toStrictEqual({ action: "deny" });
  });

  it("forwards the injected constructor's window into the service", () => {
    const fake = createFakeOverlayFactory();
    const service = createOverlayService(
      createOverlayWindowFactory(fake.factory)
    );
    service.create("editor", "panel", options);

    expect(fake.windows()).toHaveLength(1);
    expect(fake.windows()[0]?.options.width).toBe(320);
  });
});

describe("overlay service", () => {
  it("loads provided html as a data URL", () => {
    const { fake, service } = createService();
    const html = "<!doctype html><body><video></video></body>";
    service.create("editor", "panel", { ...options, html });

    expect(fake.windows()[0]?.loadedUrls()).toStrictEqual([
      toOverlayDataUrl(html),
    ]);
    expect(fake.windows()[0]?.loadedUrls()[0]).toContain(
      encodeURIComponent(html)
    );
  });

  it("presents the overlay after its content loads", async () => {
    const { fake, service } = createService();
    service.create("editor", "panel", options);

    // The fake's loadURL resolves immediately: the presentation happens on
    // the next microtask, after the awaited load.
    await Promise.resolve();
    await Promise.resolve();

    expect(fake.windows()[0]?.showCount()).toBe(1);

    // Closing before the load lands must never present a dead window.
    const second = createService();
    const handle = second.service.create("editor", "panel", options);
    handle.close();
    await Promise.resolve();
    await Promise.resolve();

    expect(second.fake.windows()[0]?.showCount()).toBe(0);
  });

  it("falls back to an empty transparent shell", () => {
    const { fake, service } = createService();
    service.create("editor", "panel", options);

    const url = fake.windows()[0]?.loadedUrls()[0] ?? "";

    expect(url.startsWith("data:text/html;charset=utf-8,")).toBe(true);
    expect(url).not.toContain("<video>");
  });

  it("closes the window once and focuses it", () => {
    const { fake, service } = createService();
    const handle = service.create("editor", "panel", options);

    handle.focus();

    expect(fake.windows()[0]?.focusCount()).toBe(1);

    handle.close();
    handle.close();

    expect(fake.windows()[0]?.closeCount()).toBe(1);
    expect(service.openWindows()).toStrictEqual([]);
  });

  it("does not focus a closed overlay", () => {
    const { fake, service } = createService();
    const handle = service.create("editor", "panel", options);
    handle.close();
    handle.focus();

    expect(fake.windows()[0]?.focusCount()).toBe(0);
  });

  it("frees the name after close so it can be reopened", () => {
    const { service } = createService();
    service.create("editor", "panel", options).close();

    expect(() => service.create("editor", "panel", options)).not.toThrow();
  });

  it("rejects a duplicate overlay name within one plugin", () => {
    const { service } = createService();
    service.create("editor", "panel", options);

    expect(() => service.create("editor", "panel", options)).toThrow(
      /already has an overlay named "panel"/u
    );
  });

  it("namespaces overlay names per plugin", () => {
    const { service } = createService();
    service.create("editor", "panel", options);

    expect(() => service.create("lyrics", "panel", options)).not.toThrow();
    expect(service.openWindows()).toStrictEqual([
      "editor/panel",
      "lyrics/panel",
    ]);
  });

  it("closes only the given plugin's windows", () => {
    const { fake, service } = createService();
    const editor = service.create("editor", "panel", options);
    service.create("lyrics", "panel", options);

    service.closeAllFor("editor");

    expect(fake.windows()[0]?.closeCount()).toBe(1);
    expect(fake.windows()[1]?.closeCount()).toBe(0);
    expect(service.openWindows()).toStrictEqual(["lyrics/panel"]);

    // A handle left over from a torn-down plugin must not close again.
    editor.close();

    expect(fake.windows()[0]?.closeCount()).toBe(1);
  });
});

describe("overlay closed notification", () => {
  it("frees the name and reports the close when the window is dismissed", () => {
    const { fake, service } = createService();
    const handle = service.create("lyrics", "panel", options);
    let closes = 0;
    handle.onClosed(() => {
      closes += 1;

      expect(service.openWindows()).toStrictEqual([]);
    });

    fake.windows()[0]?.emitClosed();

    expect(closes).toBe(1);
    // The name is back in the pool, so the next pop-out opens a window instead
    // of hitting `duplicate-overlay`.
    expect(service.openWindows()).toStrictEqual([]);
    expect(() => service.create("lyrics", "panel", options)).not.toThrow();
    expect(fake.windows()).toHaveLength(2);
  });

  it("reports one close whether the window or the handle closed it", () => {
    const { fake, service } = createService();
    const handle = service.create("lyrics", "panel", options);
    let closes = 0;
    handle.onClosed(() => {
      closes += 1;
    });

    handle.close();
    fake.windows()[0]?.emitClosed();
    handle.close();

    expect(closes).toBe(1);
    expect(fake.windows()[0]?.closeCount()).toBe(1);
    // Nothing is left subscribed to a window nobody will hear from again.
    expect(fake.windows()[0]?.closedListeners()).toBe(0);
  });

  it("stops reporting to a listener that unsubscribed", () => {
    const { fake, service } = createService();
    const handle = service.create("lyrics", "panel", options);
    let closes = 0;
    const unsubscribe = handle.onClosed(() => {
      closes += 1;
    });

    unsubscribe();
    fake.windows()[0]?.emitClosed();

    expect(closes).toBe(0);
  });

  it("notifies a listener that subscribes after the window is already gone", () => {
    const { fake, service } = createService();
    const handle = service.create("lyrics", "panel", options);
    fake.windows()[0]?.emitClosed();

    let closes = 0;
    const unsubscribe = handle.onClosed(() => {
      closes += 1;
    });

    expect(closes).toBe(1);

    unsubscribe();

    expect(closes).toBe(1);
  });

  it("stops watching geometry when the user closes the window", () => {
    const { fake, geometry, service } = createGeometryService();
    service.create("lyrics", "panel", options);

    fake.windows()[0]?.emitClosed();

    expect(fake.windows()[0]?.geometryListeners()).toBe(0);

    fake.windows()[0]?.emitGeometry({ height: 1, width: 1, x: 1, y: 1 });

    expect(geometry.writes).toStrictEqual([]);
  });
});

interface StoredGeometry {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
}

/** In-memory geometry store: the app owns the real one, this only records. */
const createFakeGeometryStore = (
  initial: Record<string, StoredGeometry> = {}
) => {
  const entries = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    entries,
    store: {
      read: (key: string) => entries.get(key),
      write: (key: string, geometry: StoredGeometry) => {
        writes.push(key);
        entries.set(key, geometry);
      },
    },
    writes,
  };
};

const createGeometryService = (
  initial: Record<string, StoredGeometry> = {}
) => {
  const fake = createFakeOverlayFactory();
  const geometry = createFakeGeometryStore(initial);
  return {
    fake,
    geometry,
    service: createOverlayService(createOverlayWindowFactory(fake.factory), {
      geometryStore: geometry.store,
    }),
  };
};

describe("overlay geometry", () => {
  it("opens at the plugin's default position when nothing is saved", () => {
    const { fake, service } = createGeometryService();
    service.create("lyrics", "panel", {
      ...options,
      defaultPosition: { x: 1440, y: 80 },
    });

    expect(fake.windows()[0]?.options.x).toBe(1440);
    expect(fake.windows()[0]?.options.y).toBe(80);
  });

  it("leaves placement to the window manager with no default and no store", () => {
    const { fake, service } = createService();
    service.create("editor", "panel", options);

    const { options: windowOptions } = fake.windows()[0] ?? {};

    expect(windowOptions).not.toHaveProperty("x");
    expect(windowOptions).not.toHaveProperty("y");
  });

  it("is not resizable unless the plugin asks", () => {
    const { fake, service } = createService();
    service.create("editor", "panel", options);
    service.create("lyrics", "panel", { ...options, resizable: true });

    expect(fake.windows()[0]?.options.resizable).toBe(false);
    expect(fake.windows()[1]?.options.resizable).toBe(true);
  });

  it("prefers saved geometry over the default position and size", () => {
    const { fake, service } = createGeometryService({
      "lyrics:panel": { height: 700, width: 500, x: 200, y: 300 },
    });
    service.create("lyrics", "panel", {
      ...options,
      defaultPosition: { x: 1440, y: 80 },
    });

    const { options: windowOptions } = fake.windows()[0] ?? {};

    expect(windowOptions).toMatchObject({
      height: 700,
      width: 500,
      x: 200,
      y: 300,
    });
  });

  it("keeps the requested size when only a position was saved", () => {
    const { fake, service } = createGeometryService({
      "lyrics:panel": { x: 10, y: 20 },
    });
    service.create("lyrics", "panel", options);

    expect(fake.windows()[0]?.options).toMatchObject({
      height: 200,
      width: 320,
      x: 10,
      y: 20,
    });
  });

  it("writes the geometry the window reports", () => {
    const { fake, geometry, service } = createGeometryService();
    service.create("lyrics", "panel", options);

    fake.windows()[0]?.emitGeometry({ height: 600, width: 480, x: 40, y: 50 });

    expect(geometry.writes).toStrictEqual(["lyrics:panel"]);
    expect(geometry.entries.get("lyrics:panel")).toStrictEqual({
      height: 600,
      width: 480,
      x: 40,
      y: 50,
    });
  });

  it("stops watching and writing once the overlay closes", () => {
    const { fake, geometry, service } = createGeometryService();
    const handle = service.create("lyrics", "panel", options);

    expect(fake.windows()[0]?.geometryListeners()).toBe(1);

    handle.close();

    expect(fake.windows()[0]?.geometryListeners()).toBe(0);

    fake.windows()[0]?.emitGeometry({ height: 1, width: 1, x: 1, y: 1 });

    expect(geometry.writes).toStrictEqual([]);
  });

  it("does not subscribe when no store was injected", () => {
    const { fake, service } = createService();
    service.create("editor", "panel", options);

    expect(fake.windows()[0]?.geometryListeners()).toBe(0);
  });
});
