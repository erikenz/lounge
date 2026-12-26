import { OVERLAY_WINDOW_ARGUMENT } from "@lounge/shell/overlay-window";
/**
 * One factory for every app-owned window: `createAppWindow(role, options)`
 * owns the preferences block, so the window creations cannot drift apart.
 *
 * Every window runs hardened: context isolation and Chromium's process sandbox
 * stay on, Node stays out of the page, and the preload exposes only the frozen,
 * channel-whitelisted `window.lounge` bridge. The watch page is isolated like
 * every other page — its UI is injected into the page's main world by main (the
 * plugin engine through `webContents.executeJavaScript`, and the settings
 * dialog through `main/settings-page.ts`) instead of sharing the preload's JS
 * world. That keeps YouTube's CSP/Trusted Types handling on Chromium's normal
 * page path and keeps app code out of the page's global scope.
 *
 * Overlays and the debug window load only app-owned documents, but share the
 * same preferences block; overlays carry an extra argument telling the preload
 * that its video hook is off.
 */
import { BrowserWindow } from "electron";
import type { BrowserWindowConstructorOptions } from "electron";

import { PRELOAD_PATH } from "./paths";

/** Which window is being created; only `overlay` gets the extra argument. */
export type AppWindowRole = "debug-overlay" | "watch";

/**
 * The sandbox block every app window gets, owned here so no window creation
 * repeats it.
 *
 * Exported because the overlay's `BrowserWindow` is created by the plugin kit:
 * it receives these preferences instead of re-stating them.
 */
export const sandboxedWebPreferences = (
  role: AppWindowRole | "overlay"
): BrowserWindowConstructorOptions["webPreferences"] => {
  const preferences: BrowserWindowConstructorOptions["webPreferences"] = {
    // Hardened baseline: no Node in the page, isolated world for the bridge,
    // renderer fully sandboxed, web security on.
    contextIsolation: true,
    nodeIntegration: false,
    preload: PRELOAD_PATH,
    sandbox: true,
    spellcheck: false,
    webSecurity: true,
  };
  // The one role-specific preference: an overlay runs the same preload, told
  // not to start the video hook.
  if (role === "overlay") {
    preferences.additionalArguments = [OVERLAY_WINDOW_ARGUMENT];
  }
  return preferences;
};

/**
 * Creates one app window with the sandbox block applied over the caller's
 * policy options (geometry, title, chrome).
 */
export const createAppWindow = (
  role: AppWindowRole,
  options: BrowserWindowConstructorOptions
): BrowserWindow =>
  new BrowserWindow({
    ...options,
    webPreferences: sandboxedWebPreferences(role),
  });
