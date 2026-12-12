# Sleep timer

A countdown that pauses playback when it reaches zero.

## What it does

- **Component (main process).** Holds the deadline and one interval that checks it every half second. At zero it sends `pause` through the app's transport seam and resets, so the same timer object is ready for the next press. It also carries the plugin's panel-command subscription: a command only ever arrives while the plugin is enabled, so the component is the single owner of timer state.
- **Overlay (one window, 280x150).** A dark panel with a big remaining-time readout, the 15 / 30 / 60 minute presets and a cancel button. Each press sends one `plugin-command` under this plugin's id. The window is not created at startup unless `autoOpenPanel` says so; the Plugins menu's "Open Sleep timer panel" entry opens it on demand, and opening an already-open panel just focuses it.
- **No transport seam.** The timer still runs and still reports what it is doing, but nothing can pause: the component logs that once at enable and the panel says the host cannot pause.

## Config

| Key             | Type    | Default | Meaning                                        |
| --------------- | ------- | ------- | ---------------------------------------------- |
| `autoOpenPanel` | boolean | `false` | Create the panel window at startup.            |
| `defaultMinutes` | 1..480 | `30`    | Length the panel shows while idle.             |

`settings` describes those two fields to the app's settings UI (`type: "boolean"`, label "Open panel automatically on start"; and `type: "number"`, 1..480, step 1, label "Default timer length (minutes)").

## Panel drift

The panel counts down on its own from the moment it asked for a timer, so the readout moves without a round trip. That countdown is display only: it is computed in the panel, a few milliseconds away from the component's deadline, so a second or so of drift is expected — the component is the only authority on when playback pauses. See the comment in `src/panel.ts`.

## Tests

`pnpm -F @lounge/plugin-sleep-timer test` covers the timer math against an injected clock and scheduler, expiry and its one-shot reset, restart, cancel, disposal of the interval, the accepted range, the command layer (start / cancel / rejections), the pause-on-expiry path with a transport fake, the transport-missing fallback, separate deadlines per enablement, the settings descriptor, the config schema, the panel document, startup gating (`autoOpenPanel` off by default) and on-demand opening via `openPanel` / the `open-panel` command.
