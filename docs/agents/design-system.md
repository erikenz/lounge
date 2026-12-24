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
- The factories never import the registration entry themselves, so the package
  stays loadable on Node (unit tests, type-only consumers) — the host owns
  registration.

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
