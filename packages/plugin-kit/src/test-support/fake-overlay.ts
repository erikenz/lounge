/**
 * Test double for the overlay window seam.
 *
 * Kept in `src` (not a `.test.ts` file) so the overlay service and the runtime
 * tests drive the same fake window factory.
 */
import type {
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

    const window: OverlayWindowLike = {
      close: () => {
        closeCount += 1;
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
      webContents: {
        setWindowOpenHandler: (handler) => {
          popupHandler = handler;
        },
      },
    };

    created.push({
      closeCount: () => closeCount,
      focusCount: () => focusCount,
      showCount: () => showCount + showInactiveCount,
      loadedUrls: () => loadedUrls,
      options,
      popupAction: () => popupHandler?.(),
    });

    return window;
  };

  return { factory, windows: () => created };
};
