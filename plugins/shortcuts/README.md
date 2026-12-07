# Media shortcuts

Global media keys for play/pause, next and previous.

## What it does

- **Component (main process).** Reads three accelerators from `plugins.shortcuts`, registers each with `ctx.keys`, and asks `ctx.transport` for the action. Play/pause is decided at press time from `state.playback.paused`, so the one key is a real toggle.
- **Overlay (one window, 280x150).** A read-only panel: the three bindings and whether the host supplied the seams. It writes nothing, so it needs no bridge call.
- **Transport.** The app owns it: a command crosses the main bridge to the music window, where the page's own media-session handler performs it. The plugin never touches the page.

## Config

| Key         | Type   | Default              | Meaning                     |
| ----------- | ------ | -------------------- | --------------------------- |
| `playPause` | string | `MediaPlayPause`     | Play/pause accelerator.     |
| `next`      | string | `MediaNextTrack`     | Next-track accelerator.     |
| `previous`  | string | `MediaPreviousTrack` | Previous-track accelerator. |

Values are Electron accelerator strings (`"MediaPlayPause"`, `"CommandOrControl+Alt+P"`, …). An empty or non-string value falls back to the default. Two bindings on the same accelerator keep the first one: the registry holds one handler per accelerator.

## Both seams are optional

`ctx.keys` (the app's global-shortcut registry) and `ctx.transport` (play/pause/next/previous) are app-provided and may be absent — a bare kit host has neither. With a seam missing the component registers **no** key at all: a grabbed key that does nothing is worse than an unbound one. The panel says which seam is missing.

## Config changes

A changed binding takes effect on the next enable. The config store has no change subscription, and re-registering on every keystroke of a settings field would be a catch-up game; disabling and re-enabling the plugin is the documented path. Disabling releases every accelerator this plugin registered.

## Tests

`pnpm -F @lounge/plugin-shortcuts test` covers the defaults and schema, defensive config reads, registration order, per-key transport action (including the paused-state toggle), duplicate bindings, both missing-seam cases, disposer teardown and the panel HTML.
