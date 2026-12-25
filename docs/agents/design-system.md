# Design system

Lounge apps build their UI on [UI SDK](https://ui-sdk.dev) — the Vercel Labs
library of UI behaviors (`@ui-sdk/core`) and its web-components adapter
(`@lounge/web`). Behaviors cover keyboard navigation, focus, selection, popups
and the ARIA those interactions need; the components rendered from them are
headless and unstyled, and Lounge supplies the styles.

## Where things live

`packages/ui` is `@lounge/ui`, the Lounge layer on top:

- `@lounge/ui` exports the component factories (`createSearchSelect`,
  `createMultiSearchSelect`), their handle types, and `LOUNGE_UI_STYLES` — the
  CSS a host app injects into the shadow root that renders the controls.
- `@lounge/ui/elements` is the registration entry: importing it registers the
  `ui-*` custom elements. Host apps import it once in their browser/preload
  entry, before the first control is created.
- `@lounge/ui/page` is the page runtime: one bundled classic script
  (`dist/page.iife.js`) that registers the elements into the CURRENT registry
  and installs the factories as `globalThis.loungeUi`. It exists for pages
  that cannot import modules — plugin UI shipped as serialised source (the
  synced-lyrics layer inside YouTube Music) embeds its text, guarded by
  `if (globalThis.loungeUi === undefined) { try { … } catch { … } }`.
- The factories never import the registration entry themselves, so the package
  stays loadable on Node (unit tests, type-only consumers) — the host owns
  registration.

## How plugins consume the design system

Plugin UI has two distinct worlds, and each gets the package differently:

- **Window/preload UI** (a settings dialog, an overlay) imports `@lounge/ui`
  the ordinary way: real modules, `@lounge/ui/elements` in the preload entry,
  factories called directly.
- **Page-serialised UI** (anything injected into a host page as a script) can
  neither import nor rely on the host's own registration — YouTube replaces
  its registry, so the app preload's registration is invisible to page-world
  code, and `customElements.get` lies (the page's adapter hides the app's
  registrations). Two things make it work: the factories are pure DOM code, so
  their `Function.prototype.toString()` is complete source and can be shipped
  as text beside the program's hooks; and the honest capability check is
  `"items" in document.createElement("ui-combobox")` — a created element
  upgrades — not the registry's `get`. `plugins/synced-lyrics` (the lyrics
  layer's picker) is the worked example.

One constraint this imposes on the app's build: the main-process bundle is
**not minified**, because a minifier renames module-scope values and a
serialised factory's body would reference names that do not exist in the page
(`buildSkeleton` arrived as `j_` live). The plugin's own serialised functions
survive mangling only because they are self-contained by design; the factory
set closes over module values and cannot be. Serialization correctness wins
over the bundle's parse-once cost.

## Conventions

- New UI surfaces (the future watch app included) compose the controls from
  `@lounge/ui` instead of hand-rolling inputs; a control the package lacks is
  built there first, from `@ui-sdk/core` behaviors, then consumed.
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
