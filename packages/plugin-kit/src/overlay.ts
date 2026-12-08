/**
 * The OS overlay window seam.
 *
 * The kit never imports Electron. The app injects a constructor-shaped function
 * (`createWindow`) and gets back an `OverlayWindowFactory`; every overlay the
 * kit opens is created through that seam, so overlays are unit-testable with a
 * plain fake window object.
 */
import { PluginKitError } from "./errors";
import type { PluginContext } from "./types";

/**
 * Structural stand-in for the slice of Electron's `WebContents` the kit needs.
 *
 * `setWindowOpenHandler` is applied by the kit as a hardening baseline: overlays
 * render plugin-supplied HTML, so a popup must never escape into an unmanaged
 * window.
 */
export interface OverlayWebContentsLike {
  setWindowOpenHandler: (handler: () => { action: "deny" }) => void;
}

/** Where an overlay window is, and how big. Partial: only x/y are required. */
export interface OverlayGeometry {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
}

/**
 * The subscriber an overlay window offers for move/resize.
 *
 * The returned function unsubscribes; the kit calls it when the overlay closes
 * so a persisted geometry write can never outlive its window.
 */
export type OverlayGeometryListener = (
  callback: (geometry: Required<OverlayGeometry>) => void
) => () => void;

/**
 * The subscriber an overlay window offers for its own destruction.
 *
 * The app implements it on top of Electron's `"closed"` event; the kit calls the
 * returned function when it stops caring. It is the single truth about a window
 * being gone: the user clicking the window's close button and a plugin calling
 * `handle.close()` both end there, because closing a window destroys it.
 */
export type OverlayClosedListener = (listener: () => void) => () => void;

/** Structural stand-in for Electron's `BrowserWindow` (overlay subset). */
export interface OverlayWindowLike {
  readonly webContents: OverlayWebContentsLike;
  loadURL: (url: string) => Promise<void>;
  close: () => void;
  focus: () => void;
  /** Presents the overlay after its content loads. `showInactive` is
   *  preferred when available so nine panels opening at startup never steal
   *  focus; real Electron windows expose both. */
  show?: () => void;
  showInactive?: () => void;
  /** Reports user moves/resizes (already debounced by the app adapter).
   *  Optional: a window that cannot report geometry simply is not persisted. */
  onGeometryChange?: OverlayGeometryListener;
  /** Reports the window's destruction. Optional: without it the kit still frees
   *  the name on its own close path, but a window the *user* closed stays booked
   *  until the plugin tears down. */
  onClosed?: OverlayClosedListener;
}

/**
 * BrowserWindow options the kit always sets for an overlay.
 *
 * Names match Electron's `BrowserWindowConstructorOptions` on purpose, so the
 * app wiring is `createOverlayWindowFactory((options) => new BrowserWindow({
 * ...options, webPreferences }))`.
 */
export interface OverlayWindowOptions {
  readonly alwaysOnTop: true;
  readonly autoHideMenuBar: true;
  readonly frame: false;
  readonly height: number;
  readonly resizable: boolean;
  readonly show: false;
  readonly skipTaskbar: true;
  readonly transparent: true;
  readonly width: number;
  /** Present only when a saved or default position resolved; otherwise the
   *  window manager's own placement applies. */
  readonly x?: number;
  readonly y?: number;
}

/** Injected constructor shape; the app closes over Electron, the kit does not. */
export type OverlayWindowFactory = (
  options: OverlayWindowOptions
) => OverlayWindowLike;

/** What a plugin asks for. Small, frameless, transparent-capable by default. */
export interface OverlayOptions {
  readonly width: number;
  readonly height: number;
  /** Inline HTML rendered in the overlay; defaults to an empty shell. */
  readonly html?: string;
  /**
   * Where this overlay opens the first time it is seen, so the nine first-party
   * panels do not stack on one another. A geometry the user has since moved or
   * resized wins over it (see {@link OverlayGeometryStore}).
   */
  readonly defaultPosition?: { readonly x: number; readonly y: number };
  /**
   * Whether the user may resize the window; defaults to `false`.
   *
   * Panels are sized to their content, and a stray resize advertises a layout
   * that does not exist. Lyrics are the exception: more lines is the point.
   */
  readonly resizable?: boolean;
}

/**
 * Persistence seam for overlay geometry; the app owns the storage.
 *
 * Keys are `${pluginId}:${name}`, the same namespace the overlay service
 * already enforces, so a plugin cannot address another plugin's window.
 */
export interface OverlayGeometryStore {
  read: (key: string) => OverlayGeometry | undefined;
  write: (key: string, geometry: OverlayGeometry) => void;
}

/** Handle a plugin owns for the lifetime of one overlay window. */
export interface OverlayHandle {
  readonly name: string;
  close: () => void;
  focus: () => void;
  /**
   * Called once the window is gone, whoever closed it, so a plugin can react to
   * the user dismissing its window (see `synced-lyrics`, which returns its
   * lyrics to the page). Subscribing to an already closed overlay notifies on the
   * spot; the returned function unsubscribes.
   */
  onClosed: (listener: () => void) => () => void;
}

export interface OverlayServiceOptions {
  /** Called when an overlay fails to load; defaults to `console.error`. */
  onLoadError?: (error: unknown, name: string) => void;
  /** Remembers where the user put each overlay; without it every overlay
   *  opens at its `defaultPosition` again on the next launch. */
  geometryStore?: OverlayGeometryStore;
}

/** Bookkeeping surface the runtime uses to tear a plugin's overlays down. */
export interface OverlayService {
  create: (
    pluginId: string,
    name: string,
    options: OverlayOptions
  ) => OverlayHandle;
  closeAllFor: (pluginId: string) => void;
  openWindows: () => readonly string[];
}

const DEFAULT_OVERLAY_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>Lounge overlay</title>",
  "<style>html,body{margin:0;height:100%;background:transparent;",
  "color:inherit;font:13px system-ui,sans-serif}</style>",
  "</head><body></body></html>",
].join("");

/** Encode overlay HTML as a data URL (no file on disk, no remote origin). */
export const toOverlayDataUrl = (html?: string): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(html ?? DEFAULT_OVERLAY_HTML)}`;

/**
 * Wrap the app's window constructor into an overlay factory.
 *
 * The kit owns the window policy (frameless, always-on-top, non-resizable, no
 * taskbar entry, transparent, shown-on-load) and denies popups; the app owns
 * `webPreferences` (preload, sandbox) because that is app configuration.
 */
export const createOverlayWindowFactory =
  (
    createWindow: (options: OverlayWindowOptions) => OverlayWindowLike
  ): OverlayWindowFactory =>
  (options) => {
    const window = createWindow(options);
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    return window;
  };

const reportLoadError = (error: unknown, name: string): void => {
  console.error("[plugin-kit] overlay failed to load", { error, name });
};

/** Unsubscriber for a listener on an overlay that was closed before it asked. */
const noop = (): void => undefined;

/**
 * Overlay bookkeeping: one window per `(pluginId, name)` pair.
 *
 * Names are namespaced per plugin, so two plugins may both own an overlay
 * called "editor"; a single plugin owning the same name twice is a bug.
 */
export const createOverlayService = (
  factory: OverlayWindowFactory,
  options: OverlayServiceOptions = {}
): OverlayService => {
  const byPlugin = new Map<string, Map<string, () => void>>();
  const onLoadError = options.onLoadError ?? reportLoadError;
  const { geometryStore } = options;

  const openWindows = (): readonly string[] =>
    [...byPlugin].flatMap(([pluginId, closes]) =>
      [...closes.keys()].map((name) => `${pluginId}/${name}`)
    );

  const create = (
    pluginId: string,
    name: string,
    overlayOptions: OverlayOptions
  ): OverlayHandle => {
    const closes = byPlugin.get(pluginId) ?? new Map<string, () => void>();
    byPlugin.set(pluginId, closes);
    if (closes.has(name)) {
      throw new PluginKitError(
        "duplicate-overlay",
        `Plugin "${pluginId}" already has an overlay named "${name}"`
      );
    }

    // The single close path: the handle, the plugin teardown and the window
    // being destroyed all land here, so a stale handle can never close an
    // already closed window and the name is freed exactly once. Declared
    // before the callbacks below because they all consult it.
    let closed = false;
    let stopWatching: (() => void) | undefined;
    let stopListeningForClose: (() => void) | undefined;
    const closedListeners = new Set<() => void>();

    const markClosed = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      // The name goes back into the pool first: a closed window that is not
      // forgotten is a `duplicate-overlay` the plugin can never get out of.
      closes.delete(name);
      stopWatching?.();
      stopWatching = undefined;
      stopListeningForClose?.();
      stopListeningForClose = undefined;
      // Copy first: a listener may subscribe again, which must not grow the set
      // this loop is walking.
      const listeners = [...closedListeners];
      closedListeners.clear();
      for (const listener of listeners) {
        listener();
      }
    };

    const close = (): void => {
      if (closed) {
        return;
      }
      markClosed();
      window.close();
    };

    // Saved geometry beats the plugin's suggestion, which beats the window
    // manager. Width and height come back with the saved position so a resized
    // lyrics panel reopens the size the user left it at.
    const geometryKey = `${pluginId}:${name}`;
    const saved = geometryStore?.read(geometryKey);
    const position = saved ?? overlayOptions.defaultPosition;
    const size = {
      height: saved?.height ?? overlayOptions.height,
      width: saved?.width ?? overlayOptions.width,
    };

    const window = factory({
      alwaysOnTop: true,
      autoHideMenuBar: true,
      frame: false,
      height: size.height,
      resizable: overlayOptions.resizable ?? false,
      show: false,
      skipTaskbar: true,
      transparent: true,
      width: size.width,
      ...(position === undefined ? {} : { x: position.x, y: position.y }),
    });

    // Observe moves/resizes only when there is somewhere to write them: an
    // overlay with no store must not pay for a listener it never reads.
    stopWatching =
      geometryStore === undefined
        ? undefined
        : window.onGeometryChange?.((geometry) => {
            if (!closed) {
              geometryStore.write(geometryKey, geometry);
            }
          });

    // The window is the single truth about being gone: this fires for the user's
    // close button as much as for `close` above, so the service never has to
    // guess which one happened.
    stopListeningForClose = window.onClosed?.(markClosed);
    if (closed) {
      // Already destroyed when we subscribed, so the window told us on the spot:
      // the subscription it just handed back has nothing left to report.
      stopListeningForClose?.();
      stopListeningForClose = undefined;
    }

    const loadOverlay = async (): Promise<void> => {
      try {
        await window.loadURL(toOverlayDataUrl(overlayOptions.html));
        // The window is created hidden (show:false) so it never paints an
        // empty frame; only now is it presentable.
        if (!closed) {
          const present = window.showInactive ?? window.show;
          present?.call(window);
        }
      } catch (error) {
        onLoadError(error, name);
      }
    };
    // Loading is asynchronous by nature, but the handle is synchronous by
    // contract: the plugin gets a window it can position and close right away.
    void loadOverlay();

    // A window that was gone before this call returns must not be booked as
    // open: the name it just gave back would be taken again.
    if (!closed) {
      closes.set(name, close);
    }

    return {
      name,
      close,
      focus: () => {
        if (!closed) {
          window.focus();
        }
      },
      onClosed: (listener) => {
        if (closed) {
          listener();
          return noop;
        }
        closedListeners.add(listener);
        return () => {
          closedListeners.delete(listener);
        };
      },
    };
  };

  const closeAllFor = (pluginId: string): void => {
    const closes = byPlugin.get(pluginId);
    if (closes === undefined) {
      return;
    }
    byPlugin.delete(pluginId);
    for (const close of closes.values()) {
      close();
    }
  };

  return { create, closeAllFor, openWindows };
};

/**
 * Open a plugin's overlay, or leave the one that is already open alone.
 *
 * Every panel plugin wrapped `ctx.overlay` in the same try/catch: the service
 * refuses a second window under one name, and that refusal IS the answer — the
 * window the caller asked for is already on screen — so it is swallowed instead
 * of turning a menu click into a crash. Any other failure still throws.
 *
 * Returns the handle when a window was opened, `undefined` when one was already
 * up. Bringing an existing window to the front needs a handle to it, which the
 * caller of this helper does not hold (only `synced-lyrics`, which tracks its
 * panel itself, does that).
 */
export const openOrFocus = (
  ctx: PluginContext,
  name: string,
  options: OverlayOptions
): OverlayHandle | undefined => {
  try {
    return ctx.overlay(name, options);
  } catch (error) {
    if (error instanceof PluginKitError && error.code === "duplicate-overlay") {
      return undefined;
    }
    throw error;
  }
};
