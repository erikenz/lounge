# Vim mode

Vim-style keyboard navigation for the music page: scroll, jump, and hint-focus links or inputs without touching the mouse.

## What it does

- **`component` only.** On enable the plugin serialises the page-world engine and asks the app to run it through `ctx.inject`; on disable it injects the engine's teardown. There is no overlay panel: the in-page HUD already shows the mode, and the keymap lives in the settings window, so a panel would restate both.
- **No data path.** The engine never reads page state, never sends anything back and never rewrites page content. It touches only DOM it owns (the HUD and hint markers), `element.focus()` and window scrolling. Playback facts still arrive in the rest of the app through CDP network traffic and `<video>` events.

## Modes and keys

| Mode | Meaning |
| --- | --- |
| **NORMAL** | vim keys are active; handled keys are swallowed |
| **INSERT** | focus is in a text field; the engine swallows **nothing**, only Esc exits |
| **HINT** | two-letter markers over focusable elements; a label focuses its target |

Defaults (every one is configurable under `keymap.<action>`):

| Action         | Key  | Behaviour                                            |
| -------------- | ---- | ---------------------------------------------------- |
| `scrollDown`   | `j`  | scroll down 60 px (smooth)                           |
| `scrollUp`     | `k`  | scroll up 60 px                                      |
| `halfPageDown` | `d`  | scroll down half a viewport                          |
| `halfPageUp`   | `u`  | scroll up half a viewport                            |
| `top`          | `gg` | scroll to the top                                    |
| `bottom`       | `G`  | scroll to the bottom                                 |
| `focusSearch`  | `/`  | focus the first visible text input, caret at the end |
| `hints`        | `f`  | show hint markers                                    |

Digits (`1`–`9`, `0`) are a count prefix for the scroll actions (`5j`), and `?` toggles the HUD. Both are reserved: the schema refuses a binding that starts with a digit or with `?`.

## Bounds

- Hint collection uses **generic** selectors only (`a[href]`, `button`, `input`, `select`, `textarea`, `[tabindex]`, and text-ish inputs for `/`) — no site-specific selectors, no page-specific assumptions. Markers are capped at 60, filtered to elements that are visible in the viewport, and a label only **focuses** its target; it never clicks it.
- Bindings are baked into the engine at install time, like every other plugin config here: a changed key applies on the next disable/enable cycle.

## Optional seam

`ctx.inject` is app-provided. Without it the plugin is inert and logs once; the component returns no disposer because nothing was installed.

## Tests

`pnpm -F @lounge/plugin-vim-mode test` covers keymap validation, resolution and sequence matching, the config schema and its read-side fallbacks, the definition and its install/disable path, and the **real serialised engine** run against a fake page (`src/test-support/vim-harness.ts`): scrolling, count prefixes, half pages, top/bottom, insert-mode gating, `/` focus and caret, hint collection (visibility filter, dedupe, cap), label focus, marker cleanup, HUD toggling, teardown and idempotent re-install.
