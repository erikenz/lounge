/**
 * Main-world entry for the Lounge page UI runtime.
 *
 * Watch runs with `contextIsolation: true`, so custom elements must register
 * in the page's main world. Main injects this bundle before the settings
 * dialog and before any plugin page script; `window.loungeUi` is the shared
 * surface plugins build their controls from.
 */
import { installLoungeUiStyles } from "@lounge/ui";
import { installLoungeUi } from "@lounge/ui/page-runtime";
import type { LoungeUiScope } from "@lounge/ui/page-runtime";

// SAFETY: the page runtime installs on the main world's window.
// oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: window is intentionally treated as the page scope the runtime writes to.
installLoungeUi(window as unknown as LoungeUiScope);
installLoungeUiStyles(document);
