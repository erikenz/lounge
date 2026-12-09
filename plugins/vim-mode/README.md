# Vim mode

Vim-style keyboard navigation for the music page: scroll, jump, and hint-focus links or inputs without touching the mouse.

## What it does

- **`component` only.** On enable the plugin serialises the page-world engine and asks the app to run it through `ctx.inject`; on disable it injects the engine's teardown. There is no overlay panel: the in-page HUD already shows the mode, and the keymap lives in the settings window, so a panel would restate both.
- **Survives a full page reload.** The app's page seam remembers the last script it ran per music window and re-runs it after `did-finish-load`, so an F5 (or a renderer reload) puts the engine back without a disable/enable cycle. The plugin arms that hook on enable and disarms it in its disposer, so a disabled plugin stays disabled across reloads. In-page (SPA) route changes do not re-run anything.
- **No data path.** The engine never reads page state, never sends anything back and never rewrites page content. It touches only DOM it owns (the HUD and hint markers), `element.focus()` and window scrolling. Playback facts still arrive in the rest of the app through CDP network traffic and `<video>` events.

## Modes and keys

| Mode       | Meaning                                                                   |
| ---------- | ------------------------------------------------------------------------- |
| **NORMAL** | vim keys are active; handled keys are swallowed                           |
| **INSERT** | focus is in a text field; the engine swallows **nothing**, only Esc exits |
| **HINT**   | markers over focusable elements; a label focuses (or clicks) its target   |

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

Keys with Ctrl, Alt or Meta held are never touched — `Ctrl+J`, `Alt+Left` and `Cmd+K` belong to the page, the browser or the desktop. Shift is not filtered: it is how `G` and `?` are typed.

## Hint action (`hintAction`)

| Value                 | Behaviour                                                                      |
| --------------------- | ------------------------------------------------------------------------------ |
| `focus` (**default**) | a label focuses its target; the next Enter belongs to the user                 |
| `click`               | a label focuses **and** clicks links (`a[href]`), `button` and `role="button"` |

Text fields, `textarea` and `select` are only ever focused: clicking into a field is not the action the user asked for, and it is the same split Vimium makes. A label whose element left the document mid-hint-mode (the page re-rendered a row) is a no-op rather than an error.

## Key ownership

A key the engine handles is **swallowed**, not just observed: the listener runs in the capture phase on `window` and calls `preventDefault`, `stopPropagation` and `stopImmediatePropagation`. Nothing downstream — document, body, the focused element, bubble or capture, including a page listener bound to `window` in the same phase — ever sees it. That is the whole point of a vim layer on a site that binds the same keys itself.

YouTube and YouTube Music bind several of the vim defaults. Each is swallowed exactly while it is bound to an action here, and passes through untouched the moment it is not:

| Key        | Site binding         | Here                            |
| ---------- | -------------------- | ------------------------------- |
| `f`        | fullscreen           | swallowed → hint mode           |
| `?`        | shortcuts dialog     | swallowed → HUD toggle          |
| `/`        | search focus         | swallowed → our search focus    |
| `j` / `k`  | seek ±10 s           | swallowed → scroll              |
| `l`        | seek +10 s           | **not bound** → still seeks     |
| digits     | seek to a percentage | swallowed → count prefix        |
| `gg` / `G` | —                    | swallowed (`g` as a prefix too) |

Unmapped keys (`Space` play/pause, `m`, `c`, arrows, `Enter`), Esc outside hint mode and any key with Ctrl, Alt or Meta held stay untouched. **INSERT** swallows nothing at all — every key, Esc included, reaches the field and the page. **HINT** swallows its label characters and Esc, so a typed label cannot also fire a site shortcut (`d` both labels a marker and scrolls in NORMAL mode).

## Bounds

- Hint collection uses **generic** selectors only (`a[href]`, `button`, `input`, `select`, `textarea`, `[tabindex]`, and text-ish inputs for `/`) — no site-specific selectors, no page-specific assumptions. Markers are capped at 60 and filtered to elements that are visible in the viewport.
- Labels are **one keystroke** while there are at most 26 markers and two beyond that, never mixed within one activation (the engine resolves an exact match first, so a short label would shadow the long label starting with it). Doubled letters are skipped, and consecutive markers start with different letters — the scattering idea from Vimium's `AlphabetHints.hintStrings`, reimplemented here.
- Scrolling is **instant**, never `behavior: "smooth"`: a throttled renderer abandons the native animation part-way (measured in this app), and a key that lands where it says is worth more than one that sometimes does not.
- Bindings and the hint action are baked into the engine at install time, like every other plugin config here: a change applies on the next disable/enable cycle.

## Optional seam

`ctx.inject` is app-provided. Without it the plugin is inert and logs once; the component returns no disposer because nothing was installed.

## Tests

`pnpm -F @lounge/plugin-vim-mode test` covers keymap validation, resolution and sequence matching, the config schema and its read-side fallbacks, the definition and its install/disable path, and the **real serialised engine** run against a fake page (`src/test-support/vim-harness.ts`): scrolling, count prefixes, half pages, top/bottom, insert-mode gating, `/` focus and caret, hint collection (visibility filter, dedupe, cap), label focus and click (including the fields that must never be clicked), detaching mid-hint-mode, modified-key filtering, marker cleanup, HUD toggling, teardown and idempotent re-install. The app side of the reload hook (script memory per window, the arm/disarm toggle, destroyed-window cleanup) is covered by `apps/music/src/main/plugins.test.ts`.
