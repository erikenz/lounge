/**
 * Media-session transport bridge: reach the page's OWN transport handlers.
 *
 * There is no way to read a `MediaSession` action handler back, so the only way
 * to "next track" or "previous track" without touching YouTube's UI is to call
 * the function the page itself registered. That function lives in the page's
 * JavaScript world, and the preload lives in the isolated one: with
 * `contextIsolation: true` (which this app never relaxes) a wrapper installed on
 * `navigator.mediaSession.setActionHandler` in the preload is invisible to the
 * page, and the page's own calls never reach it. Verified live, not assumed.
 *
 * So the capture runs where the handlers are:
 *
 * 1. {@link installMediaSessionCapture} is a self-contained function that the
 *    preload serializes and executes in the MAIN world before any page script
 *    runs. It wraps `setActionHandler`, remembers the four transport handlers
 *    (`"play"`, `"pause"`, `"nexttrack"`, `"previoustrack"`), and still forwards
 *    every call to the real API so the page keeps its media-key integration. It
 *    also listens for one DOM event and answers it by running the handler.
 * 2. {@link requestTransportAction} is the isolated-world side: it writes the
 *    action into a `data-` attribute, dispatches the event and reads the answer
 *    back from the attribute. Both directions are plain strings, which is the
 *    only kind of value that crosses a world boundary safely; `CustomEvent.detail`
 *    does not.
 *
 * The event round trip is synchronous (DOM event dispatch is), so a caller knows
 * immediately whether the page could handle the action.
 *
 * Capture is best-effort from install time onward: a handler the page registered
 * before the wrapper existed cannot be recovered. In practice the wrapper lands
 * before the page's scripts, and YouTube Music (re)registers its handlers on
 * player init, so both `play`/`pause` and `nexttrack`/`previoustrack` are
 * available — verified in the live check.
 */

import type { MediaSessionActionName } from "@lounge/shell/media-session-actions";

/**
 * A recorded media-session handler.
 *
 * `details` is the standard `MediaSessionActionDetails` shape; only `action` is
 * ever supplied, because that is what a player reads from it.
 */
export type MediaSessionHandler = (details?: {
  readonly action?: string;
}) => void;

/** The slice of `MediaSession` the bridge touches. */
export interface MediaSessionLike {
  setActionHandler: MediaSessionSetActionHandler;
}

/**
 * `setActionHandler` plus the marker our wrapper carries.
 *
 * The marker rides on the function object, which is the one place available in
 * both worlds without an extra global: it is how a second install notices the
 * capture is already in place.
 */
export interface MediaSessionSetActionHandler {
  (action: string, handler: MediaSessionHandler | null): void;
  loungeTransportWrapped?: boolean;
}

/** `data-` attributes, as the one shared channel between the two worlds. */
export type MediaSessionDataset = Record<string, string | undefined>;

/**
 * The slice of `document` both worlds use.
 *
 * Deliberately structural and dependency-free: the same code runs in the page,
 * in the preload, and in a test with a fake document.
 */
export interface MediaSessionDocumentLike {
  readonly documentElement: {
    readonly dataset: MediaSessionDataset;
  } | null;
  readonly addEventListener: (type: string, listener: () => void) => void;
  readonly dispatchEvent: (event: Event) => boolean;
}

/** Event the isolated world dispatches to ask the page for one action. */
const TRANSPORT_REQUEST_EVENT = "lounge-transport-request";

/** Attribute carrying the pending request (JSON). */
const TRANSPORT_REQUEST_KEY = "loungeTransport";

/** Attribute carrying the page's answer (JSON). */
const TRANSPORT_RESULT_KEY = "loungeTransportResult";

/**
 * Installs the capture in the world it runs in.
 *
 * MUST stay self-contained: the preload serializes this function with
 * `Function.prototype.toString` and evaluates the source in the page's world, so
 * it may reference only its own parameters, its own locals and browser globals
 * (`Event`, `JSON`). Anything imported or module-scoped would be missing there.
 *
 * Installs the wrapper immediately and the event channel as soon as
 * `documentElement` exists: when the preload runs, the main-world document has
 * no element yet, and the request channel is only needed long after load.
 */
export const installMediaSessionCapture = (
  document: MediaSessionDocumentLike,
  session: MediaSessionLike
): void => {
  if (session.setActionHandler.loungeTransportWrapped === true) {
    return;
  }

  const handlers = new Map<string, MediaSessionHandler>();
  const transportActions = new Set([
    "play",
    "pause",
    "nexttrack",
    "previoustrack",
  ]);
  const original = session.setActionHandler;

  const wrapped: MediaSessionSetActionHandler = (
    action: string,
    handler: MediaSessionHandler | null
  ): void => {
    if (transportActions.has(action)) {
      if (handler === null) {
        handlers.delete(action);
      } else {
        handlers.set(action, handler);
      }
    }
    // Forwarded either way: watching a call must not change it.
    original.call(session, action, handler);
  };

  wrapped.loungeTransportWrapped = true;
  session.setActionHandler = wrapped;

  const attachChannel = (): void => {
    // Literals, not the exported constants: this function is serialized into
    // another world, where nothing module-scoped exists. The parity test in
    // `media-session.test.ts` fails if these drift from the constants below.
    const root = document.documentElement;
    if (root === null || root.dataset.loungeTransportChannel === "1") {
      return;
    }
    root.dataset.loungeTransportChannel = "1";

    document.addEventListener("lounge-transport-request", () => {
      const anchor = document.documentElement;
      if (anchor === null) {
        return;
      }

      let request: { action?: string; id?: string } = {};
      try {
        request = JSON.parse(anchor.dataset.loungeTransport ?? "{}") as {
          action?: string;
          id?: string;
        };
      } catch {
        request = {};
      }

      const handler =
        request.action === undefined ? undefined : handlers.get(request.action);
      let handled = false;

      if (handler !== undefined) {
        try {
          handler({ action: request.action });
          handled = true;
        } catch {
          handled = false;
        }
      }

      if (handled) {
        try {
          // Tells page plugins that the app asked for this move, so a comment
          // like the autoplay guard does not mistake it for the site acting on
          // its own. Literal name: this function is serialized into the page.
          document.dispatchEvent(
            new CustomEvent("lounge-player-command", {
              detail: { action: request.action },
            })
          );
        } catch {
          // A plugin missing this hint just behaves as before.
        }
      }

      anchor.dataset.loungeTransportResult = JSON.stringify({
        handled,
        id: request.id,
      });
      document.dispatchEvent(new Event("loungeTransportResult"));
    });
  };

  if (document.documentElement === null) {
    document.addEventListener("readystatechange", attachChannel);
    document.addEventListener("DOMContentLoaded", attachChannel);
    return;
  }

  attachChannel();
};

/**
 * Asks the page to run its handler for one action.
 *
 * Returns `false` when the page has no handler (or the channel is not installed
 * yet), which the caller reports as "transport unavailable" instead of guessing.
 * A stale answer from an earlier request is rejected by its id.
 */
export const requestTransportAction = (
  document: MediaSessionDocumentLike,
  action: MediaSessionActionName
): boolean => {
  const root = document.documentElement;
  if (root === null) {
    return false;
  }

  requestCounter += 1;
  const id = `${requestCounter}`;
  root.dataset[TRANSPORT_REQUEST_KEY] = JSON.stringify({ action, id });
  document.dispatchEvent(new Event(TRANSPORT_REQUEST_EVENT));

  const raw = document.documentElement?.dataset[TRANSPORT_RESULT_KEY];
  if (raw === undefined) {
    return false;
  }

  try {
    const result = JSON.parse(raw) as { handled?: boolean; id?: string };
    return result.id === id && result.handled === true;
  } catch {
    return false;
  }
};

/** Request ids only need to be unique within one page. */
let requestCounter = 0;

/** What the preload has to supply to install the capture. */
export interface PageTransportInstallerOptions {
  /** Runs a source string in the page's main world (`webFrame.executeJavaScript`). */
  readonly execute: (source: string) => Promise<unknown>;
  /** Sink for a failed install; the page must never break over this. */
  readonly warn: (message: string) => void;
}

/**
 * Installs {@link installMediaSessionCapture} in the main world.
 *
 * The source is derived from the function itself, so the code that is tested in
 * this package is exactly the code that runs in the page.
 */
export const installPageTransport = (
  options: PageTransportInstallerOptions
): void => {
  const source = `(${installMediaSessionCapture.toString()})(document, navigator.mediaSession)`;

  options.execute(source).catch(() => {
    options.warn("media-session capture could not be installed in the page");
  });
};
