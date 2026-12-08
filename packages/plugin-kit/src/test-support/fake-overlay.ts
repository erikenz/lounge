/**
 * Test double for the overlay window seam.
 *
 * Kept in `src` (not a `.test.ts` file) so the overlay service and the runtime
 * tests drive the same fake window factory.
 */
import type {
  OverlayGeometry,
  OverlayWindowFactory,
  OverlayWindowLike,
  OverlayWindowOptions,
} from "../overlay";

export interface FakeOverlayWindow {
  readonly options: OverlayWindowOptions;
  readonly loadedUrls: () => readonly string[];
  readonly closeCount: () => number;
  readonly focusCount: () => number;
  /** How often the window was presented (show or showInactive). */
  readonly showCount: () => number;
  /** Result of the popup handler the kit installed, if any. */
  readonly popupAction: () => { action: "deny" } | undefined;
  /** Simulates a user move/resize; a no-op when nobody subscribed. */
  readonly emitGeometry: (geometry: Required<OverlayGeometry>) => void;
  /** Live subscribers after the kit (un)subscribed. */
  readonly geometryListeners: () => number;
  /** Simulates the window being destroyed, as Electron's `"closed"` does —
   *  whether the user clicked it or the kit called `close`. */
  readonly emitClosed: () => void;
  /** Live window-destroyed subscribers after the kit (un)subscribed. */
  readonly closedListeners: () => number;
}

export interface FakeOverlayFactory {
  readonly factory: OverlayWindowFactory;
  readonly windows: () => readonly FakeOverlayWindow[];
}

export const createFakeOverlayFactory = (): FakeOverlayFactory => {
  const created: FakeOverlayWindow[] = [];

  const factory: OverlayWindowFactory = (options) => {
    const loadedUrls: string[] = [];
    let closeCount = 0;
    let focusCount = 0;
    let showCount = 0;
    let showInactiveCount = 0;
    let popupHandler: (() => { action: "deny" }) | undefined;
    const geometrySubscribers = new Set<
      (geometry: Required<OverlayGeometry>) => void
    >();
    const closedSubscribers = new Set<() => void>();

    const window: OverlayWindowLike = {
      close: () => {
        closeCount += 1;
        // Real Electron destroys the window, which is what reports `"closed"`;
        // the fake does the same so both close paths meet the same listener.
        for (const listener of closedSubscribers) {
          // oxlint-disable-next-line promise/prefer-await-to-callbacks, callback-return
          listener();
        }
      },
      focus: () => {
        focusCount += 1;
      },
      show: () => {
        showCount += 1;
      },
      showInactive: () => {
        showInactiveCount += 1;
      },
      loadURL: (url) => {
        loadedUrls.push(url);
        return Promise.resolve();
      },
      // The seam under test is `listener(callback)` by contract, so the fake has
      // to accept one.
      // oxlint-disable-next-line promise/prefer-await-to-callbacks
      onGeometryChange: (callback) => {
        geometrySubscribers.add(callback);
        return () => {
          geometrySubscribers.delete(callback);
        };
      },
      onClosed: (listener) => {
        closedSubscribers.add(listener);
        return () => {
          closedSubscribers.delete(listener);
        };
      },
      webContents: {
        setWindowOpenHandler: (handler) => {
          popupHandler = handler;
        },
      },
    };

    created.push({
      closeCount: () => closeCount,
      closedListeners: () => closedSubscribers.size,
      emitClosed: () => {
        for (const listener of closedSubscribers) {
          // oxlint-disable-next-line promise/prefer-await-to-callbacks, callback-return
          listener();
        }
      },
      emitGeometry: (geometry) => {
        for (const callback of geometrySubscribers) {
          // oxlint-disable-next-line promise/prefer-await-to-callbacks, callback-return
          callback(geometry);
        }
      },
      focusCount: () => focusCount,
      geometryListeners: () => geometrySubscribers.size,
      showCount: () => showCount + showInactiveCount,
      loadedUrls: () => loadedUrls,
      options,
      popupAction: () => popupHandler?.(),
    });

    return window;
  };

  return { factory, windows: () => created };
};
