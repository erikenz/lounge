/**
 * The two things a picker pill can do, as serialisable functions.
 *
 * They live here rather than inside `./layer-runtime` because that module's
 * installer is shipped to the page with `Function.prototype.toString` and must
 * not reference module scope — and because a helper that captures nothing is
 * exactly what the plugin's lint policy wants at module scope. `./page` injects
 * both into the layer the same way it injects the row painter.
 *
 * That serialisation is the constraint on this module: every function below is
 * self-contained (no imports, no module-scope values, no closures) and types are
 * erased before it reaches a page.
 */

/** Marks one picker pill as the selected source, or not. */
export const paintPickerPill = (button: HTMLElement, active: boolean): void => {
  button.className = active
    ? "lounge-lyrics-pick active"
    : "lounge-lyrics-pick";
  button.setAttribute("aria-pressed", active ? "true" : "false");
};

/**
 * Asks the app for the floating window, from inside the music page.
 *
 * The page has no other way back to the main process: the app's preload bridge
 * (`window.lounge`) is the one channel, and `set-config` — writing this plugin's
 * `display` — is the generic command every plugin accepts. The component
 * follows that write through its config subscription, so it sees the change on
 * the spot, tears the in-page layer down and opens the panel without the page
 * needing a second message to describe what it wants.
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
