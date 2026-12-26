import { describe, expect, it, vi } from "vitest";

import type {
  MediaSessionDataset,
  MediaSessionDocumentLike,
  MediaSessionHandler,
  MediaSessionLike,
} from "./media-session";
import {
  installMediaSessionCapture,
  installPageTransport,
  requestTransportAction,
} from "./media-session";

/**
 * A two-world test bed.
 *
 * The "page world" is a `document` + `MediaSession` a test can inspect, modelled
 * closely enough that the installer cannot tell it apart from the real thing:
 * `dataset` is a plain object, listeners are plain functions, and dispatching an
 * event runs them synchronously, exactly as the DOM does.
 */
const createPageWorld = () => {
  const listeners = new Map<string, (() => void)[]>();
  const dataset: MediaSessionDataset = {};
  let element: { readonly dataset: MediaSessionDataset } | null = null;

  const document: MediaSessionDocumentLike = {
    addEventListener: (type, listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    dispatchEvent: (event) => {
      for (const listener of listeners.get(event.type) ?? []) {
        listener();
      }
      return true;
    },
    get documentElement() {
      return element;
    },
  };

  const forwarded: { action: string; handler: MediaSessionHandler | null }[] =
    [];
  const session: MediaSessionLike = {
    setActionHandler: (action, handler) => {
      forwarded.push({ action, handler });
    },
  };

  /** Mimics the parser: the element appears once the document has content. */
  const mountElement = (): void => {
    element = { dataset };
    document.dispatchEvent(new Event("readystatechange"));
  };

  return { dataset, document, forwarded, listeners, mountElement, session };
};

describe(installMediaSessionCapture, () => {
  it("records the four transport actions and forwards every call", () => {
    const world = createPageWorld();
    world.mountElement();
    installMediaSessionCapture(world.document, world.session);
    const play = vi.fn<(...args: unknown[]) => unknown>();
    const next = vi.fn<(...args: unknown[]) => unknown>();

    world.session.setActionHandler("play", play);
    world.session.setActionHandler("nexttrack", next);

    // The page keeps its own media-key integration: every call still reaches the
    // real API.
    expect(world.forwarded.map((call) => call.action)).toStrictEqual([
      "play",
      "nexttrack",
    ]);
    expect(requestTransportAction(world.document, "play")).toBe(true);
    expect(play).toHaveBeenCalledWith({ action: "play" });
    expect(requestTransportAction(world.document, "nexttrack")).toBe(true);
    expect(next).toHaveBeenCalledWith({ action: "nexttrack" });
  });

  it("lets a later call replace the earlier handler, like the API does", () => {
    const world = createPageWorld();
    world.mountElement();
    installMediaSessionCapture(world.document, world.session);
    const first = vi.fn<(...args: unknown[]) => unknown>();
    const second = vi.fn<(...args: unknown[]) => unknown>();

    world.session.setActionHandler("pause", first);
    world.session.setActionHandler("pause", second);

    expect(requestTransportAction(world.document, "pause")).toBe(true);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it("clears a handler when the page passes null", () => {
    const world = createPageWorld();
    world.mountElement();
    installMediaSessionCapture(world.document, world.session);

    world.session.setActionHandler(
      "play",
      vi.fn<(...args: unknown[]) => unknown>()
    );
    world.session.setActionHandler("play", null);

    expect(requestTransportAction(world.document, "play")).toBe(false);
  });

  it("does not record actions outside the transport set", () => {
    const world = createPageWorld();
    world.mountElement();
    installMediaSessionCapture(world.document, world.session);

    world.session.setActionHandler(
      "seekbackward",
      vi.fn<(...args: unknown[]) => unknown>()
    );

    expect(world.forwarded.map((call) => call.action)).toStrictEqual([
      "seekbackward",
    ]);
    expect(requestTransportAction(world.document, "previoustrack")).toBe(false);
  });

  it("reports no handler for an action the page never registered", () => {
    const world = createPageWorld();
    world.mountElement();
    installMediaSessionCapture(world.document, world.session);

    expect(requestTransportAction(world.document, "nexttrack")).toBe(false);
  });

  it("survives a throwing handler and reports it as unhandled", () => {
    const world = createPageWorld();
    world.mountElement();
    installMediaSessionCapture(world.document, world.session);
    world.session.setActionHandler("nexttrack", () => {
      throw new Error("page blew up");
    });

    expect(requestTransportAction(world.document, "nexttrack")).toBe(false);
  });

  it("installs the channel once, even when asked twice", () => {
    const world = createPageWorld();
    world.mountElement();
    installMediaSessionCapture(world.document, world.session);
    const handler = vi.fn<(...args: unknown[]) => unknown>();
    world.session.setActionHandler("nexttrack", handler);

    installMediaSessionCapture(world.document, world.session);

    expect(world.session.setActionHandler.loungeTransportWrapped).toBe(true);
    expect(requestTransportAction(world.document, "nexttrack")).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });

  it("defers the channel until the document element exists", () => {
    const world = createPageWorld();
    installMediaSessionCapture(world.document, world.session);
    const handler = vi.fn<(...args: unknown[]) => unknown>();
    world.session.setActionHandler("play", handler);

    // Wrapper is live immediately, before the listener could be attached.
    expect(requestTransportAction(world.document, "play")).toBe(false);

    world.mountElement();

    expect(requestTransportAction(world.document, "play")).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe(requestTransportAction, () => {
  it("ignores a stale answer from an earlier request", () => {
    // No capture installed at all: the only thing in the channel is an answer to
    // some earlier request, which must not be mistaken for this one's.
    const world = createPageWorld();
    world.mountElement();
    world.dataset.loungeTransportResult = JSON.stringify({
      handled: true,
      id: "stale",
    });

    expect(requestTransportAction(world.document, "play")).toBe(false);
  });
});

/** An `execute` that cannot reach the page at all. */
const unreachableExecute = (): Promise<unknown> =>
  Promise.reject(new Error("no frame"));

describe(installPageTransport, () => {
  it("runs the tested installer source in another world", async () => {
    const world = createPageWorld();
    world.mountElement();
    const execute = vi.fn<(source: string) => Promise<unknown>>(
      (source: string) =>
        Promise.resolve(
          // The serialized source may only touch its parameters and globals; if it
          // captured anything module-scoped, this would throw.
          // oxlint-disable-next-line no-new-func, typescript/no-implied-eval, typescript/no-unsafe-call -- evaluating the serialized installer IS the assertion.
          new Function("document", "navigator", source)(world.document, {
            mediaSession: world.session,
          })
        )
    );
    const warn = vi.fn<(...args: unknown[]) => unknown>();

    installPageTransport({ execute, warn });
    await Promise.resolve();

    const handler = vi.fn<(...args: unknown[]) => unknown>();
    world.session.setActionHandler("previoustrack", handler);

    expect(execute).toHaveBeenCalledOnce();
    expect(warn).not.toHaveBeenCalled();
    expect(requestTransportAction(world.document, "previoustrack")).toBe(true);
    expect(handler).toHaveBeenCalledWith({ action: "previoustrack" });
  });

  it("warns instead of throwing when the page cannot be reached", async () => {
    const warn = vi.fn<(...args: unknown[]) => unknown>();

    installPageTransport({ execute: unreachableExecute, warn });
    await Promise.resolve();

    expect(warn).toHaveBeenCalledWith(
      "media-session capture could not be installed in the page"
    );
  });
});
