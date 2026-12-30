# Design system

Lounge apps build their UI on [UI SDK](https://ui-sdk.dev) — the Vercel Labs
library of UI behaviors (`@ui-sdk/core`) and its web-components adapter
(`@lounge/web`). Behaviors cover keyboard navigation, focus, selection, popups
and the ARIA those interactions need; the components rendered from them are
headless and unstyled, and Lounge supplies the styles.

Lounge's styles come from shadcn's `ui-sdk` base, style `ui-sdk-rhea`, ported
onto `@ui-sdk/web` custom elements. The generated shadcn components are React
wrappers around `@ui-sdk/react`; Lounge has no React runtime and serialises
plain DOM functions into pages, so the shadcn theme and component recipes are
implemented as vanilla DOM factories and `lounge-ui-*` classes instead. Keep
using the shadcn token names and recipes as the source of truth.

## Where things live

- `packages/ui/components.json` — the shadcn configuration (preset
  `b27GcrRo`, base `ui-sdk`, style `ui-sdk-rhea`, Tailwind CSS entry
  `src/styles.css`).
- `packages/ui/src/styles.css` — the theme tokens (YouTube / YouTube Music
  first, then `--lounge-theme-*` app overrides), Tailwind v4 `@theme inline`
  mappings, and shadcn-equivalent component recipes written as `@apply` rules on
  `lounge-ui-*` classes. Edit this file to change the theme or a component
  style. `packages/ui/src/theme.ts` + `theme-file.ts` load an optional
  `theme.json` from the app's user-data directory, derive the
  `--lounge-theme-*` variables, and push them over IPC to every app document
  (including a page-level YouTube / YouTube Music token override). The
  settings dialog's Appearance view stores `appearance.customTheme` and
  `appearance.mode` (`system` / `dark` / `light`) in `config.json`; main
  applies the mode through Electron's `nativeTheme`, disables `theme.json`
  when custom theming is off, and otherwise uses the built-in light palette
  in `theme.ts` when light is selected. With custom theming on, the palette
  and mode come from `theme.json` (any tool can write it; main watches the
  file and keeps the last valid theme across malformed/partial writes).
  `theme.json` accepts either `colors` (Lounge tokens, e.g. `background`,
  `card`, `primary`, `radius`), a portable terminal-style `palette` block
  (`background`, `foreground`, `accent`, `selection`, `muted`,
  `lighter-background`, ANSI colors) that `theme.ts` maps onto Lounge tokens,
  or both with `colors` winning. `contrib/omarchy/` ships the optional Omarchy
  user template and publisher hook built on this format.
- `packages/ui/scripts/build-styles.mjs` — compiles `styles.css` with
  Tailwind's CLI (`source(none)`, no utility class scanning) and writes the
  injectable `LOUNGE_UI_STYLES` string to `src/generated-styles.ts`. Tailwind's
  own `:root` and universal defaults are folded into the Lounge scopes so the
  stylesheet can be injected into a host page without restyling it.
- `@lounge/ui` exports the component factories (`createSelect`,
  `createInput`, `createButton`, `createSearchSelect`,
  `createMultiSearchSelect`), their handle types, `LoungePageRuntime`,
  `LOUNGE_UI_STYLES`, `installLoungeUiStyles` and the string-only
  `@lounge/ui/styles` entry.
- `@lounge/ui/elements` is the registration entry: importing it registers the
  `ui-*` custom elements (`ui-button`, `ui-combobox`, `ui-input`, `ui-select`).
  Host apps import it once in their browser/preload entry, before the first
  control is created.
- `@lounge/ui/page-runtime` registers the elements in the current registry and
  installs the factories and stylesheet as `globalThis.loungeUi`. Hosts that
  bundle their own page script import its `installLoungeUi` helper; hosts that
  ship a classic script use `@lounge/ui/page` (`dist/page.iife.js`).
- `@lounge/ui/update-toast` is the shared update toast component (previously in
  `@lounge/shell`), kept in the UI package so it shares the theme.
- The factories never import the registration entry themselves, so the package
  stays loadable on Node (unit tests, type-only consumers) — the host owns
  registration.

After editing `packages/ui/src/styles.css`, run
`pnpm -F @lounge/ui build:styles` to regenerate `src/generated-styles.ts`. The
package's tests fail with a stale-generated-file message if this is skipped.

## How plugins consume the design system

Plugin UI has two distinct worlds, and each gets the package differently:

- **Window/preload UI** (a settings dialog, an overlay) imports `@lounge/ui`
  the ordinary way: real modules, `@lounge/ui/elements` in the preload entry,
  factories called directly. Overlay panels rendered as `data:` documents
  inline `LOUNGE_UI_STYLES` from `@lounge/ui/styles` and mark their document
  root `lounge-ui-scope`.
- **Page-serialised UI** (anything injected into a host page as a script) can
  neither import nor rely on the preload's registration — watch runs with
  `contextIsolation: true`, so its preload is in another world. Watch builds
  `apps/watch/src/page/world/ui-entry.ts` (via `src/page-world/ui-entry.ts`)
  into `out/page/ui.js`; main injects it into the page's main world before the
  settings dialog and before any plugin page script. `installLoungeUi`
  registers `ui-*` elements and `installLoungeUiStyles` injects the shared
  stylesheet once. Plugins build their controls from `window.loungeUi`
  (`createSelect`, `createInput`, `createButton`, `createSearchSelect`,
  `createMultiSearchSelect`) and can use the shared `lounge-ui-*` classes and
  tokens after adding `lounge-ui-scope` to their root. `plugins/watch/watch-later`
  is the worked example. When a host cannot install the runtime (Lounge Music's
  synced-lyrics layer), the preload installs the shared stylesheet and the
  serialised layer embeds `LOUNGE_UI_STYLES`; the factories are pure DOM code,
  so their `Function.prototype.toString()` can be shipped as text beside the
  program's hooks, and the honest capability check is
  `"items" in document.createElement("ui-combobox")` — a created element
  upgrades — not `customElements.get`, which the page's adapter may lie about.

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
  Lounge factory exists, and new styling should reuse the shadcn theme tokens
  and `lounge-ui-*` recipes instead of hardcoding palette values or one-off
  component CSS.
- Mark a page/document root `lounge-ui-scope` when it uses the shared theme
  tokens or classes; that also scopes Tailwind's internal property defaults.
  Never rely on `:root` or unscoped generic selectors in the shared stylesheet:
  it is injected into YouTube pages.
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
