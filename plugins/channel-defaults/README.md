# Channel defaults

Remembers a volume per channel and applies it whenever that channel comes up.

## What it does

- **Component (main process).** Follows track starts. The author of the current track is remembered in `channels` (first-seen order, capped at 50). A track change to an author with a stored default writes that level immediately through the store's writer, then arms one re-assert for that `videoId`: the next volume change on that same track either differs from the default (a late YouTube restore, or a user change) and the default is written once more, or it already matches and the marker is dropped. That covers both event orderings at the cost of at most one extra write per track start; after the marker is spent, user changes stand. The app forwards each write to the page's `<video>` element, so the default takes effect with no UI involved.
- The track that is already playing when the plugin is enabled counts as a start, so enabling mid-track has an effect.
- **Overlay (one window, 280x200).** A frameless, always-on-top panel listing the channels that were played, newest first, each with a number input holding its stored default.

## Config

| Key        | Type                   | Default | Meaning                     |
| ---------- | ---------------------- | ------- | --------------------------- |
| `defaults` | `Record<author, 0..1>` | `{}`    | Level to apply per channel. |
| `channels` | `string[]`, max 50     | `[]`    | Authors that were played.   |

Both live under `plugins.channel-defaults`. `setChannelDefault` clamps before it writes, so a stored level is always inside the schema range.

No `settings` descriptor: the editable state is the per-channel table its panel renders, not a scalar field, so there is nothing for a generated settings form to show.

## v1 limitation

Overlay windows get no preload, so the panel cannot send an edit back to the main process: the inputs display the stored defaults, and changing one needs an overlay bridge. The main-side write path (`setChannelDefault`) is implemented and tested; it is what the panel will call once that bridge exists.

## Tests

`pnpm -F @lounge/plugin-channel-defaults test` covers clamping, junk values, `Object.hasOwn` lookups, the played-channel list and its cap, apply/no-op behaviour, the immediate write plus its single re-assert (both orderings), the enable-mid-track path, the disposer and the panel HTML.
