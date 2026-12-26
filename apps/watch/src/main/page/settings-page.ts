/**
 * Injects the page-world settings dialog bundle into the watch page.
 *
 * The dialog lives in the page's main world because the design system's
 * custom elements cannot register in an isolated preload world. The bundle is
 * built separately by `vite.settings.config.mts` into `out/page/settings.js`
 * and executed with `webContents.executeJavaScript`; this module owns only
 * reading that asset and the guard around injection.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { isYouTubeUrl } from "../../shared/youtube-origin";

// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
export const SETTINGS_PAGE_PATH = path.join(__dirname, "../page/settings.js");

/** The slice of `webContents` the injector drives. */
export interface SettingsPageTarget {
  readonly executeJavaScript: (code: string) => Promise<unknown>;
  readonly getURL: () => string;
  readonly isDestroyed: () => boolean;
}

/** The page-bound script source, loaded once per process. */
let cachedScript: string | undefined;

export const settingsPageScript = (): string => {
  cachedScript ??= readFileSync(SETTINGS_PAGE_PATH, "utf-8");
  return cachedScript;
};

/**
 * Runs the settings bundle in the page's main world.
 *
 * Only a live YouTube document is a target. A missing or failed script is
 * logged and reported as `false`; it must never take down the page or a menu
 * click that asked for settings. The optional `script` parameter is the test
 * seam — production reads the built asset through `settingsPageScript`.
 */
export const injectSettingsPage = async (
  target: SettingsPageTarget,
  script?: string
): Promise<boolean> => {
  if (target.isDestroyed() || !isYouTubeUrl(target.getURL())) {
    return false;
  }

  try {
    await target.executeJavaScript(script ?? settingsPageScript());
    return true;
  } catch (error: unknown) {
    console.warn("[lounge-watch] settings page injection failed", error);
    return false;
  }
};
