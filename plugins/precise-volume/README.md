# Precise volume

Fine-grained volume for Lounge: a 0.01-step slider with a numeric readout, and the memory of the level you left it at.

## What it does

- **Component (main process).** Writes the remembered level through the store's writer when it is enabled, so a coarse move made in YouTube's own UI comes back to the exact value you set here. It then follows the store and stores the live level again whenever it moved by at least one panel step (1%).
- **Overlay (one window, 280x120).** A frameless, always-on-top panel with its own dark styling: slider, percentage readout. It is this plugin's document — nothing is injected into `music.youtube.com`.

## Config

| Key      | Type           | Default | Meaning                            |
| -------- | -------------- | ------- | ---------------------------------- |
| `step`   | 0.001..1       | `0.01`  | Slider granularity.                |
| `volume` | 0..1, optional | —       | Last level, written by the plugin. |

Both live under `plugins.precise-volume` and are reachable only through `ctx.get` / `ctx.set`, which is also what validates them.

`settings` describes `step` to the app's settings UI (`type: "number"`, 0.001..0.1, step 0.001, label "Adjustment step (slider)"). The panel bakes the step into its slider when it opens, so a changed step applies to the next open.

## v1 limitation

Overlay windows render plugin HTML but get no preload, so a panel has no channel back into the main process. The slider and the readout stay in step with each other inside the window; handing the value to the component needs an overlay bridge, which does not exist yet. Everything the component does (restoring the remembered level, persisting the live one) works today.

## Tests

`pnpm -F @lounge/plugin-precise-volume test` covers clamping, rounding, the config schema, the restore-on-enable path, the store mirror, the sub-step noise filter and the disposer.
