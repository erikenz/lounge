/**
 * The page-injection seam: the one sanctioned way a plugin runs code in the
 * watch page's main world, with reload survival and per-plugin ownership.
 */
import type { PluginContext } from "@lounge/plugin-kit";
import { BrowserWindow } from "electron";

import { isTransportTarget } from "../ipc/transport";
import type { PageUiTarget } from "../page/page-ui";

/**
 * The slice of a `BrowserWindow` the page-inject seam drives.
 *
 * The same structural seam `./transport` and `./snapshot-targets` use: the seam
 * only ever asks whether the window is a live music page, injects one script
 * into it, and hooks that window's own reload, so that is all it names instead
 * of a whole `BrowserWindow`.
 */
interface InjectableWindow {
  readonly isDestroyed: () => boolean;
  readonly webContents: {
    /** A reload keeps the id, which is what the seam keys its memory on. */
    readonly id: number;
    readonly getURL: () => string;
    readonly isDestroyed: () => boolean;
    readonly executeJavaScript: (script: string) => Promise<unknown>;
    readonly on: (event: "did-finish-load", listener: () => void) => void;
    readonly once: (event: "destroyed", listener: () => void) => void;
  };
}

/**
 * Runs one page-world script in one window, logging instead of throwing.
 *
 * A window destroyed mid-teardown, or a page that refuses the script, must not
 * turn a plugin's disable path into an exception; the seam's contract is that it
 * tried, not that the page accepted.
 */
const injectIntoWindow = async (
  window: InjectableWindow,
  script: string,
  preparePage?: PageUiTargetPreparer
): Promise<void> => {
  try {
    if (preparePage !== undefined) {
      await preparePage(window.webContents);
    }
    await window.webContents.executeJavaScript(script);
  } catch (error: unknown) {
    console.warn("[lounge-watch] page script rejected", error);
  }
};

/** What the seam remembers about one music window. */
interface RememberedPage {
  /** The newest script each plugin delivered there, keyed by plugin id. */
  readonly scripts: Map<string, string>;
  /** The window it was delivered to, for the re-run after a reload. */
  readonly window: InjectableWindow;
}

/**
 * The page seam, one instance per plugin.
 *
 * `forPlugin` binds the memory to one plugin id, which is what keeps two
 * injecting plugins independent: what a reload re-runs of one plugin is exactly
 * what that plugin last delivered, and nothing another plugin does can change it.
 */
export interface WatchPageInjectHost {
  /** A page seam bound to one plugin, so its remembered scripts are its own. */
  readonly forPlugin: (
    pluginId: string
  ) => NonNullable<PluginContext["inject"]>;
  /**
   * Forgets everything a disabled plugin last delivered, on every watched
   * music window. Called after its disposer's teardown script has been
   * dispatched to the live document, so a later `did-finish-load` re-runs
   * nothing of this plugin while every other plugin's slot stays intact.
   */
  readonly clear: (pluginId: string) => void;
}

/**
 * The seam the app hands to every plugin context (`ctx.inject`)
 *
 * The ONE way a plugin may run code in the music page, and only for a
 * user-facing interaction engine: the script is executed in the page's main
 * world, where it can listen for keys and drive the page's own focus/scroll. It
 * is deliberately not a data path — everything the integration layer knows about
 * playback still arrives through CDP network traffic and `<video>` events, so a
 * plugin cannot use this to read state back.
 *
 * Targeting reuses the transport window filter ({@link isTransportTarget}): the
 * music page is the only window whose world is a music page, while an overlay is
 * a `data:` document and the settings/debug windows are `file:` pages. Windows
 * are looked up per call (the music window can be reopened) and a failure is
 * logged, not thrown: the seam promises delivery nowhere, only that it tried.
 *
 * ## Surviving a full page load
 *
 * An injected engine lives in the page's world, so a real navigation (F5, a
 * renderer crash reload, a link that leaves the SPA) takes it with the document.
 * That used to mean "disable and re-enable the plugin", which is not a keyboard
 * feature a user should have to know about. The seam therefore remembers the
 * newest script per plugin per music window (keyed by `webContents.id`, which a
 * reload keeps) and runs them again when that window finishes loading a new
 * document.
 *
 * `did-finish-load` is the right event for this: it fires once per real document
 * load, after the DOM exists — unlike `did-navigate`, which fires before the page
 * can be scripted — and it does not fire for an in-page route change, so SPA
 * navigation does not re-run anything. A re-run would be harmless anyway (every
 * engine guards its own install with a page flag), which is what keeps the seam
 * honest when a plugin is fast and a reload is unlucky.
 *
 * ## Ownership: one memory per plugin, and no shared switch
 *
 * The decision to re-run is the seam's, made from what each plugin last
 * delivered. A plugin owns its slot in that memory by delivering a script there,
 * and a newer delivery replaces it. Disposing therefore means delivering the
 * teardown script — which both injecting plugins do — so a later reload re-runs
 * the uninstaller rather than the engine, and no plugin can silence another
 * plugin's re-run. There is deliberately no seam-wide or per-plugin flag: an off
 * switch two plugins can write is exactly how one disable used to delete the
 * other's layer.
 */
export type PageUiTargetPreparer = (target: PageUiTarget) => Promise<unknown>;

export const createPageInjectHost = (
  options: { readonly preparePage?: PageUiTargetPreparer } = {}
): WatchPageInjectHost => {
  const pages = new Map<number, RememberedPage>();
  const watched = new Set<number>();

  const reinject = (id: number): void => {
    const entry = pages.get(id);
    if (entry === undefined) {
      return;
    }
    // Every plugin's own newest script, in first-delivery order: one plugin's
    // teardown is not another plugin's answer to "re-run me".
    for (const script of entry.scripts.values()) {
      void injectIntoWindow(entry.window, script, options.preparePage);
    }
  };

  /**
   * Subscribes one window to its own reloads, once.
   *
   * A window that is gone is dropped from both maps, so a reopened music window
   * starts clean and nothing accumulates across window lifetimes.
   */
  const watch = (window: InjectableWindow, id: number): void => {
    if (watched.has(id)) {
      return;
    }
    try {
      watched.add(id);
      window.webContents.on("did-finish-load", () => {
        reinject(id);
      });
      window.webContents.once("destroyed", () => {
        watched.delete(id);
        pages.delete(id);
      });
    } catch (error: unknown) {
      // A renderer that is already gone cannot reload; nothing to hook up.
      console.warn("[lounge-watch] page reload hook skipped", error);
    }
  };

  return {
    clear: (pluginId) => {
      for (const entry of pages.values()) {
        entry.scripts.delete(pluginId);
      }
    },
    forPlugin: (pluginId) => ({
      page: async (script) => {
        const targets = BrowserWindow.getAllWindows().filter((window) =>
          isTransportTarget(window)
        );
        await Promise.all(
          targets.map(async (window) => {
            const { id } = window.webContents;
            const scripts = pages.get(id)?.scripts ?? new Map<string, string>();
            scripts.set(pluginId, script);
            pages.set(id, { scripts, window });
            watch(window, id);
            await injectIntoWindow(window, script, options.preparePage);
          })
        );
      },
    }),
  };
};
