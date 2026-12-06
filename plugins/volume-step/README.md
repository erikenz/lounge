# Volume step

Nudges the volume by a fixed step and shows where it landed.

## What it does

- **Component (main process).** Follows the store and remembers the live level in `plugins.volume-step.volume` once it moved by at least one percent. It never writes to the store, so it cannot feed itself.
- **Overlay (one window, 280x120).** A frameless, always-on-top panel with a `-` button, the current level and a `+` button. It opens at the remembered level.
- **Write path.** `stepVolume(ctx, -1 | 1)` clamps `current ± step` into 0..1 and writes it through the store's writer; the app forwards that to the page's `<video>` element.

## Config

| Key      | Type           | Default | Meaning                    |
| -------- | -------------- | ------- | -------------------------- |
| `step`   | 0.001..1       | `0.05`  | How far one nudge goes.    |
| `volume` | 0..1, optional | —       | Last level, written by us. |

`settings` describes `step` to the app's settings UI (`type: "number"`, 0.01..0.5, step 0.01, label "Step size (± buttons)"). The panel bakes the step into its script when it opens; nudges in the main process (`stepVolume`) read it live, so a changed step applies immediately there and to the panel on its next open.

## v1 limitation

Overlay windows get no preload, so the buttons cannot send a nudge to the main process: the panel updates its own readout and stops there. `stepVolume` is the main-side entry point a future overlay bridge (or a global shortcut registered by the app) would call.

## Tests

`pnpm -F @lounge/plugin-volume-step test` covers clamping, rounding, step resolution, the store write, nudging in both directions, clamping at both ends, the level memory with its noise filter, the disposer and the panel HTML.
