import { OVERLAY_WINDOW_ARGUMENT } from "@lounge/shell/overlay-window";
/**
 * One factory for every app-owned window: `createAppWindow(role, options)`
 * owns the preferences block, so the window creations cannot drift apart.
 *
 * Roles differ in exactly one preference: an overlay panel reaches main
 * through the same preload as every other window, told via
 * `additionalArguments` that its video hook is off
 * (`OVERLAY_WINDOW_ARGUMENT`).
 *
 * The music window is the one deliberate hardening-versus-capability balance,
 * and it weighs the OWNER'S call, not a default: the app is what its installed
 * plugins make of it, the user chooses those plugins and owns that risk, and
 * the product's core value is reshaping the music page. Chromium's isolated
 * worlds null `customElements` in any preload — so with context isolation on,
 * no design-system component (`@lounge/ui`'s `ui-*` elements) can ever upgrade
 * in the preload that builds the settings dialog, and the page's own world is
 * not an alternative either: the music page replaces its registry. The music
 * window therefore runs with `sandbox: false` and `contextIsolation: false`, so
 * its preload shares the page's world, registers the design system into the
 * real registry before the page's scripts run, and can reach everything a
 * page-shaping plugin needs. `nodeIntegration: false` keeps the page out of
 * Node either way, and the bridge stays the channel-whitelisted API.
 *
 * Overlays and the debug window load only app-owned documents with no
 * page-shaping to do, so they keep the fully hardened block.
 */
import { BrowserWindow } from "electron";
import type { BrowserWindowConstructorOptions } from "electron";

import { PRELOAD_PATH } from "./paths";

/** Which window is being created; only `overlay` gets the extra argument. */
export type AppWindowRole = "debug-overlay" | "music";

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
  const hardened: BrowserWindowConstructorOptions["webPreferences"] = {
    // Hardened baseline for app-owned documents: no Node in the page, isolated
    // world for the bridge, renderer fully sandboxed, web security on.
    contextIsolation: true,
    nodeIntegration: false,
    preload: PRELOAD_PATH,
    sandbox: true,
    spellcheck: false,
    webSecurity: true,
  };
  const preferences: BrowserWindowConstructorOptions["webPreferences"] =
    role === "music"
      ? {
          // Capability-first, per the owner's call: the preload shares the
          // page's world (see the factory doc comment). Node stays out of the
          // PAGE itself; the preload keeps the whitelisted bridge and nothing
          // else reaches the page.
          ...hardened,
          contextIsolation: false,
          sandbox: false,
        }
      : hardened;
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
