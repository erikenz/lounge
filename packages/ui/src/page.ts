/**
 * The Lounge design system's page runtime: the whole system as one
 * self-contained classic script for pages that cannot import modules.
 *
 * Plugin UI that runs inside a host page is serialised with
 * `Function.prototype.toString` — imports do not survive that trip. This entry
 * exists for exactly that case: Vite bundles it into `dist/page.iife.js`, a
 * classic script that
 *
 * 1. registers the `ui-*` element family, and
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
import { installLoungeUiStyles } from "./install-styles";
import { installLoungeUi } from "./page-runtime";
import type { LoungeUiScope } from "./page-runtime";

// SAFETY: the runtime installs on whatever global object evaluates the bundle.
// oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: globalThis is intentionally treated as the page scope the runtime writes to.
installLoungeUi(globalThis as unknown as LoungeUiScope);
installLoungeUiStyles(document);
