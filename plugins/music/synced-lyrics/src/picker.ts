/**
 * What the picker's pop-out button does, as a serialisable function.
 *
 * It lives here rather than inside `./layer-runtime` because that module's
 * installer is shipped to the page with `Function.prototype.toString` and must
 * not reference module scope — and because a helper that captures nothing is
 * exactly what the plugin's lint policy wants at module scope. `./page` injects
 * it into the layer the same way it injects the row painter.
 *
 * That serialisation is the constraint on this module: the function below is
 * self-contained (no imports, no module-scope values, no closures) and types are
 * erased before it reaches a page.
 */

// The one channel a page-side helper can use to reach the plugin: the app's
// preload bridge (`window.lounge`) carrying a `set-config` plugin command —
// the generic write every plugin accepts, and the one thing the component
// follows through its config subscription.
//
// Both exported functions carry their own copy of this body on purpose: they
// are serialised into the page with `Function.prototype.toString`, so each
// must be self-contained — no module-scope helper survives the trip (the
// failed attempt is what the layer tests caught).

/** Asks the app for the floating window (the `display` config key).
 *
 * Fire-and-forget by contract, and silent when the bridge is missing: a page
 * loaded outside the app keeps its in-tab lyrics, which is the whole feature
 * minus the button.
 */
export const requestPopout = (): void => {
  interface PageBridge {
    readonly invoke?: (channel: string, payload: unknown) => unknown;
  }
  // SAFETY: `lounge` is the app's preload bridge, which nothing in the page's
  // type world declares. Every member below is feature-checked before use, so a
  // missing or half-built bridge is a no-op rather than a crash.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the preload bridge is invisible to the page's type world; every member is feature-checked below.
  const bridge = (globalThis as unknown as { lounge?: PageBridge }).lounge;
  const invoke = bridge?.invoke;
  if (typeof invoke !== "function") {
    return;
  }
  try {
    const answer = invoke("plugin-command", {
      action: "set-config",
      pluginId: "synced-lyrics",
      value: { path: "display", value: "window" },
    }) as { catch?: (onReject: () => null) => unknown } | undefined;
    if (answer !== undefined && typeof answer.catch === "function") {
      answer.catch(() => null);
    }
  } catch {
    // A rejected command leaves the in-tab lyrics in place: the click simply
    // cannot open a window it is not allowed to ask for.
  }
};

/**
 * Re-aims the lyrics lookup at the provider the user picked in the lyrics
 * tab (the `provider` config key): the component re-fetches the current
 * track from that provider, and future tracks start there.
 *
 * Same fire-and-forget contract as {@link requestPopout}.
 */
export const requestProvider = (provider: string): void => {
  interface PageBridge {
    readonly invoke?: (channel: string, payload: unknown) => unknown;
  }
  // SAFETY: `lounge` is the app's preload bridge, which nothing in the page's
  // type world declares. Every member below is feature-checked before use, so
  // a missing or half-built bridge is a no-op rather than a crash.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the preload bridge is invisible to the page's type world; every member is feature-checked below.
  const bridge = (globalThis as unknown as { lounge?: PageBridge }).lounge;
  const invoke = bridge?.invoke;
  if (typeof invoke !== "function") {
    return;
  }
  try {
    const answer = invoke("plugin-command", {
      action: "set-config",
      pluginId: "synced-lyrics",
      value: { path: "provider", value: provider },
    }) as { catch?: (onReject: () => null) => unknown } | undefined;
    if (answer !== undefined && typeof answer.catch === "function") {
      answer.catch(() => null);
    }
  } catch {
    // A rejected command leaves the lyrics as they are: the page simply
    // cannot ask for a write it is not allowed to make.
  }
};
