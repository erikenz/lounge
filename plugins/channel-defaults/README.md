# Channel defaults

Remembers a volume per channel and applies it whenever that channel comes up.

## What it does

- **Component (main process).** Follows track starts. The author of the current track is remembered in `channels` (first-seen order, capped at 50), and if `defaults[author]` exists and differs from the live level by more than 0.001 it is written through the store's writer. The app forwards that write to the page's `<video>` element, so the default takes effect with no UI involved.
- The track that is already playing when the plugin is enabled counts as a start, so enabling mid-track has an effect.
- **Overlay (one window, 280x200).** A frameless, always-on-top panel listing the channels that were played, newest first, each with a number input holding its stored default.

## Config

| Key        | Type                   | Default | Meaning                     |
| ---------- | ---------------------- | ------- | --------------------------- |
| `defaults` | `Record<author, 0..1>` | `{}`    | Level to apply per channel. |
| `channels` | `string[]`, max 50     | `[]`    | Authors that were played.   |

Both live under `plugins.channel-defaults`. `setChannelDefault` clamps before it writes, so a stored level is always inside the schema range.

## v1 limitation

Overlay windows get no preload, so the panel cannot send an edit back to the main process: the inputs display the stored defaults, and changing one needs an overlay bridge. The main-side write path (`setChannelDefault`) is implemented and tested; it is what the panel will call once that bridge exists.

## Tests

`pnpm -F @lounge/plugin-channel-defaults test` covers clamping, junk values, `Object.hasOwn` lookups, the played-channel list and its cap, apply/no-op behaviour, the enable-mid-track path, the disposer and the panel HTML.
