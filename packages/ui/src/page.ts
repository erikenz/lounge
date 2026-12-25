/**
 * The Lounge design system's page runtime: the whole system as one
 * self-contained classic script for pages that cannot import modules.
 *
 * Plugin UI that runs inside a host page (the music app's lyrics layer inside
 * YouTube Music) is serialised with `Function.prototype.toString` — imports do
 * not survive that trip. This entry exists for exactly that case: Vite bundles
 * it into `dist/page.iife.js`, a classic script that
 *
 * 1. registers the `ui-combobox` element family (`@ui-sdk/web/combobox`), and
 * 2. installs the Lounge factories and tokens as `globalThis.loungeUi`.
 *
 * Evaluating it twice is safe: the element definitions are guarded on
 * `customElements.get`, and the assignment overwrites itself with an equal
 * value. A host that embeds the bundle text guards with
 * `if (globalThis.loungeUi === undefined) { <bundle> }` so the cost is paid
 * once per page.
 *
 * The factories themselves are the ones from `./index` — bundled here with
 * their element dependency, so a page that installs this runtime has the same
 * controls, behaviors and styles as a host that imports the package properly.
 */
// Runtime import: this bundle only ever runs in a browser-like page, where
// registration is the point.
import "@ui-sdk/web/combobox";
import {
  createMultiSearchSelect,
  createSearchSelect,
  LOUNGE_UI_STYLES,
} from "./index";

/** What `globalThis.loungeUi` offers to a page's serialised UI. */
interface LoungePageRuntime {
  readonly createMultiSearchSelect: typeof createMultiSearchSelect;
  readonly createSearchSelect: typeof createSearchSelect;
  /** The controls' stylesheet, for the host to append to its style node. */
  readonly styles: string;
}

// SAFETY: `globalThis` is untyped by construction — the runtime installs on
// whatever global object evaluates the bundle, and every member it offers is
// feature-checked by the consumer (`globalThis.loungeUi?.createSearchSelect`).
// oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above; the page global is the deliberately narrowest honest contract.
const scope = globalThis as unknown as { loungeUi?: LoungePageRuntime };

scope.loungeUi = {
  createMultiSearchSelect,
  createSearchSelect,
  styles: LOUNGE_UI_STYLES,
};
