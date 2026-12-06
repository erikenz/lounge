# Skip clipboard

Copies `title — author` of the current track, and keeps a small local list of tracks you meant to skip.

## What it does

- **Overlay (one window, 280x140).** A frameless, always-on-top panel showing the current track and a "Copy & mark skip" button. The click runs `navigator.clipboard.writeText` inside the panel's own document — our page, no access to `music.youtube.com`.
- **Component (main process).** Follows track starts. When a track whose id is on the local skip list begins, it logs a console warning and removes the entry, so the same track cannot trigger the same warning on every start.
- **Skip list.** `plugins.skip-clipboard.skipped`, newest entries last, capped at `plugins.skip-clipboard.cap` ids (default 200, 1..1000); the newest push the oldest out.

## Config

| Key       | Type       | Default | Meaning                      |
| --------- | ---------- | ------- | ---------------------------- |
| `skipped` | `string[]` | `[]`    | Video ids on the skip list.  |
| `cap`     | 1..1000    | `200`   | How many ids the list keeps. |

`settings` describes `cap` to the app's settings UI (label "Skip list size limit"); `recordSkip` reads it through `readCapacity`, which clamps a hand-edited value into 1..1000 and falls back to 200.

## v1 limitations

1. **No transport seam.** A plugin cannot move YouTube's transport, so a listed track is warned about, not skipped. `recordSkip` is the main-side entry point a future transport would call.
2. **No overlay → main channel.** Overlay windows get no preload, so the button's copy half works inside the panel while the "mark" half needs an overlay bridge. The mark entry point (`recordSkip`) is in place and tested.

## Tests

`pnpm -F @lounge/plugin-skip-clipboard test` covers the list (order, dedupe, cap, clearing, junk values), the label format, the warn-once-and-drop behaviour, the disposer, the panel contents and metadata escaping.
