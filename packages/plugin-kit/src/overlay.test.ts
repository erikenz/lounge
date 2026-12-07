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
    expect(window?.options).toEqual({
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

    expect(fake.windows()[0]?.popupAction()).toEqual({ action: "deny" });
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

    expect(fake.windows()[0]?.loadedUrls()).toEqual([toOverlayDataUrl(html)]);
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
    expect(service.openWindows()).toEqual([]);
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
    expect(service.openWindows()).toEqual(["editor/panel", "lyrics/panel"]);
  });

  it("closes only the given plugin's windows", () => {
    const { fake, service } = createService();
    const editor = service.create("editor", "panel", options);
    service.create("lyrics", "panel", options);

    service.closeAllFor("editor");

    expect(fake.windows()[0]?.closeCount()).toBe(1);
    expect(fake.windows()[1]?.closeCount()).toBe(0);
    expect(service.openWindows()).toEqual(["lyrics/panel"]);

    // A handle left over from a torn-down plugin must not close again.
    editor.close();
    expect(fake.windows()[0]?.closeCount()).toBe(1);
  });
});
