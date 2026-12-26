# Design system

Lounge apps build their UI on [UI SDK](https://ui-sdk.dev) — the Vercel Labs
library of UI behaviors (`@ui-sdk/core`) and its web-components adapter
(`@lounge/web`). Behaviors cover keyboard navigation, focus, selection, popups
and the ARIA those interactions need; the components rendered from them are
headless and unstyled, and Lounge supplies the styles.

## Where things live

`packages/ui` is `@lounge/ui`, the Lounge layer on top:

- `@lounge/ui` exports the component factories (`createSelect`,
  `createInput`, `createButton`, `createSearchSelect`,
  `createMultiSearchSelect`), their handle types, `LoungePageRuntime`, and
  `LOUNGE_UI_STYLES` — the CSS a host app injects into the shadow root or page
  stylesheet that renders the controls.
- `@lounge/ui/elements` is the registration entry: importing it registers the
  `ui-*` custom elements (`ui-button`, `ui-combobox`, `ui-input`, `ui-select`).
  Host apps import it once in their browser/preload entry, before the first
  control is created.
- `@lounge/ui/page-runtime` registers the elements in the current registry and
  installs the factories and stylesheet as `globalThis.loungeUi`. Hosts that
  bundle their own page script import its `installLoungeUi` helper; hosts that
  ship a classic script use `@lounge/ui/page` (`dist/page.iife.js`).
- The factories never import the registration entry themselves, so the package
  stays loadable on Node (unit tests, type-only consumers) — the host owns
  registration.

## How plugins consume the design system

Plugin UI has two distinct worlds, and each gets the package differently:

- **Window/preload UI** (a settings dialog, an overlay) imports `@lounge/ui`
  the ordinary way: real modules, `@lounge/ui/elements` in the preload entry,
  factories called directly.
- **Page-serialised UI** (anything injected into a host page as a script) can
  neither import nor rely on the preload's registration — watch runs with
  `contextIsolation: true`, so its preload is in another world. Lounge Watch
  builds `apps/watch/src/page/ui-entry.ts` into `out/page/ui.js` and main
  injects it into the page's main world before the settings dialog and before
  any plugin page script runs. Plugins therefore build their controls from
  `window.loungeUi` (`createSelect`, `createInput`, `createButton`,
  `createSearchSelect`, `createMultiSearchSelect`) and append
  `window.loungeUi.styles` to their style node; `plugins/watch/watch-later` is the
  worked example. When a host cannot install the runtime (Lounge Music's
  synced-lyrics layer), two fallbacks still work: the factories are pure DOM
  code, so their `Function.prototype.toString()` can be shipped as text beside
  the program's hooks, and the honest capability check is
  `"items" in document.createElement("ui-combobox")` — a created element
  upgrades — not `customElements.get`, which the page's adapter may lie
  about.

One constraint this imposes on the app's build: the main-process bundle is
**not minified**, because a minifier renames module-scope values and a
serialised factory's body would reference names that do not exist in the page
(`buildSkeleton` arrived as `j_` live). The plugin's own serialised functions
survive mangling only because they are self-contained by design; the factory
set closes over module values and cannot be. Serialization correctness wins
over the bundle's parse-once cost.

## Conventions

- New UI surfaces in apps and plugins compose controls from `@lounge/ui`
  instead of hand-rolling inputs, buttons or selects; a control the package
  lacks is built there first from UI SDK behaviors, then consumed. Plugins
  should not add native `<button>`/`<input>`/`<select>` UI of their own when a
  Lounge factory exists.
- The factories use only a small DOM surface (`createElement`, `append`,
  `className`, `textContent`, `setAttribute`, `dataset`, `addEventListener`,
  `hidden`/`disabled`/`value`), so tests can run them against a fake DOM on
  Node with no jsdom. Keep new factories inside that surface.
- Elements must be registered before `createElement` returns them upgraded:
  import `@lounge/ui/elements` in the app entry, never lazily beside a control.

## Reading the docs

Before building a new component with ui-sdk, read the docs that ship with the
packages: `node_modules/@ui-sdk/web/docs/llms.txt`, then the relevant component
page under `docs/components/` and `docs/rendering.md`. To compose behaviors
directly, search `node_modules/@ui-sdk/core/docs/core.md` by heading.
