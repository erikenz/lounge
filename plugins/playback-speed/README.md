# Playback speed

Five speed presets, plus a default rate applied to every track.

## What it does

- **Component (main process).** Applies `defaultRate` once on enable and again on every track start — YouTube resets the element's rate when it initialises a new track, so a one-off would not stay a default. The rate this plugin last applied is remembered in config, so a start whose rate is already in place sends nothing (no per-start spam), and a preset chosen in the panel survives until the next start.
- **Overlay (one window, 280x130).** Preset buttons: 0.75×, 1×, 1.25×, 1.5×, 2×. A press sends one `plugin-command` (`set-speed`); main validates the rate and calls `ctx.playback.setSpeed`, which the app forwards as a `playback-command` of `{ type: "speed", rate }`.
- **Write path.** `handlePanelCommand` validates 0.25..4, remembers the rate, then asks the seam. The panel reports what the app did with the command, not what the element did — the seam is fire-and-forget.

## Config

| Key           | Type          | Default | Meaning                                                     |
| ------------- | ------------- | ------- | ----------------------------------------------------------- |
| `defaultRate` | 0.25..4       | `1`     | Applied on enable and on every track start.                 |
| `rate`        | 0.25..4, opt. | —       | Last rate this plugin applied (bookkeeping, not a setting). |

`settings` describes `defaultRate` to the settings UI (`type: "number"`, 0.25..4, step 0.05, label "Default playback speed").

## Optional seam

`ctx.playback` is app-provided. Without it the component applies nothing and says so once, the panel's buttons are disabled, and the command is rejected loudly.

## Tests

`pnpm -F @lounge/plugin-playback-speed test` covers the schema and settings descriptor, the enable-time application, re-application on track start (replacing a preset), the no-spam comparison, the missing-seam path, the disposer, panel command validation (range and unknown actions) and the panel HTML.
