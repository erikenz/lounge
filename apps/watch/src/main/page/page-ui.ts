/**
 * Injects the Lounge page UI runtime into the watch page's main world.
 *
 * The runtime registers the design system's `ui-*` elements and installs the
 * Lounge factories and stylesheet on `window.loungeUi`, where serialised plugin
 * page scripts can reuse them. It is built separately by
 * `vite.page.config.mts` into `out/page/ui.js` and executed with
 * `webContents.executeJavaScript`; this module owns reading that asset, the
 * cache per document, and the guard around injection.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { isYouTubeUrl } from "../../shared/youtube-origin";

// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
export const PAGE_UI_PATH = path.join(__dirname, "../page/ui.js");

/** The slice of `webContents` the injector drives. */
export interface PageUiTarget {
  readonly executeJavaScript: (code: string) => Promise<unknown>;
  readonly getURL: () => string;
  readonly isDestroyed: () => boolean;
}

/** The page-bound script source, loaded once per process. */
let cachedScript: string | undefined;

export const pageUiScript = (): string => {
  cachedScript ??= readFileSync(PAGE_UI_PATH, "utf-8");
  return cachedScript;
};

const injections = new WeakMap<PageUiTarget, Promise<boolean>>();

/**
 * Runs the page UI runtime in the page's main world.
 *
 * Only a live YouTube document is a target. A missing or failed script is
 * logged and reported as `false`; it must never take down the page. The
 * optional `script` parameter is the test seam — production reads the built
 * asset through `pageUiScript`.
 */
export const injectPageUi = async (
  target: PageUiTarget,
  script?: string
): Promise<boolean> => {
  if (target.isDestroyed() || !isYouTubeUrl(target.getURL())) {
    return false;
  }

  try {
    await target.executeJavaScript(script ?? pageUiScript());
    return true;
  } catch (error: unknown) {
    console.warn("[lounge-watch] page UI injection failed", error);
    return false;
  }
};

/**
 * Ensures the runtime has run once for the current document of `target`.
 *
 * The cached promise is shared by the settings dialog and every plugin page
 * script, so the bundle is injected once per document and no script can race
 * ahead of the elements it needs. Call {@link resetPageUi} on real navigation.
 */
export const ensurePageUi = (
  target: PageUiTarget,
  script?: string
): Promise<boolean> => {
  const existing = injections.get(target);
  if (existing !== undefined) {
    return existing;
  }
  const pending = injectPageUi(target, script);
  injections.set(target, pending);
  return pending;
};

/** Forgets the cached injection for a document that is navigating away. */
export const resetPageUi = (target: PageUiTarget): void => {
  injections.delete(target);
};
