/**
 * The Lounge design system's page runtime installer.
 *
 * The runtime registers the `ui-*` elements into the current page registry and
 * installs the factories and stylesheet on `loungeUi`, where serialised plugin
 * UI can find them. Hosts either embed the prebuilt classic script from
 * `@lounge/ui/page` (see `./page.ts`) or bundle this entry into their own page
 * script.
 */
import "./elements";
import {
  createButton,
  createInput,
  createMultiSearchSelect,
  createSearchSelect,
  createSelect,
  LOUNGE_UI_STYLES,
} from "./index";
import type { LoungePageRuntime } from "./index";

/** The global object shape a page runtime installs on. */
export interface LoungeUiScope {
  loungeUi?: LoungePageRuntime;
}

/**
 * Registers the design-system elements and exposes the page controls on
 * `scope.loungeUi`. Calling it again on the same scope keeps the existing
 * runtime, so hosts can install it lazily and idempotently.
 */
export const installLoungeUi = (scope: LoungeUiScope): LoungePageRuntime => {
  if (scope.loungeUi !== undefined) {
    return scope.loungeUi;
  }
  const runtime: LoungePageRuntime = {
    createButton,
    createInput,
    createMultiSearchSelect,
    createSearchSelect,
    createSelect,
    styles: LOUNGE_UI_STYLES,
  };
  scope.loungeUi = runtime;
  return runtime;
};
