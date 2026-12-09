/**
 * One factory for every app-owned window: `createAppWindow(role, options)`
 * owns the sandbox block, so the window creations cannot drift apart.
 *
 * Roles differ in exactly one preference: an overlay panel reaches main
 * through the same sandboxed preload as every other window, told via
 * `additionalArguments` that its video hook is off
 * (`OVERLAY_WINDOW_ARGUMENT`). Everything else — no Node in the page, an
 * isolated world for the bridge, a fully sandboxed renderer — is the hard
 * security baseline and is identical for every role. Do not relax it.
 *
 * An overlay's window itself is created by the plugin kit over
 * {@link sandboxedWebPreferences} handed in from `plugins.ts`; every window
 * this module creates goes through the factory.
 */
import { BrowserWindow } from "electron";
import type { BrowserWindowConstructorOptions } from "electron";

import { OVERLAY_WINDOW_ARGUMENT } from "../shared/overlay-window";
import { PRELOAD_PATH } from "./paths";

/** Which window is being created; only `overlay` gets the extra argument. */
export type AppWindowRole = "debug-overlay" | "music" | "settings";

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
    // Hard security baseline: no Node in the page, isolated world for the
    // bridge, renderer fully sandboxed. Do not relax these.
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
