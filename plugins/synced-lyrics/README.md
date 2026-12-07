# `synced-lyrics`

A lyrics panel that follows the music, with the current line highlighted, plus an optional translation into a language you pick.

## What it shows

The app has most of the lyrics already: the integration core turns YouTube's timed transcript cues into `lyrics: { kind: "timed", lines: [{ text, startTimeMs }] }` and a description shelf into `{ kind: "static", text }`. The panel subscribes to the `state-snapshot` push every window gets and renders whatever is in `state.lyrics`:

| `state.lyrics` | Panel |
| --- | --- |
| `null` | "No lyrics". |
| `{kind:"static"}` | The text as one scrollable block, nothing highlighted. |
| `{kind:"timed"}` | One row per line; the line whose `startTimeMs` has passed (the last one at or before `playback.currentTime`) is highlighted and scrolled into view. |

The highlight moves only when the active line changes, and the rows are rebuilt only when the lyric set itself changes: a snapshot arrives on every playback tick, so anything else would fight the scroll position several times a second.

## Where timed lyrics come from

YouTube's lyrics shelf is only ever **static text**, so a track with no transcript would never get a highlighted line. The plugin's component therefore asks **LRCLIB** (`https://lrclib.net`) for a timed set on every track start, from the main process:

```
GET https://lrclib.net/api/get?artist_name=&track_name=&duration=   -> one record, or 404
GET https://lrclib.net/api/search?artist_name=&track_name=          -> array, fallback
GET https://lrclib.net/api/search?q=<artist> <title>                -> array, last resort
```

- `duration` is whole seconds from `track.lengthSeconds` (or the media element's own duration once it is known); `artist_name` strips YouTube's auto-generated `"… - Topic"` channel suffix, and `track_name` drops `(Official Video)`-style bracket noise.
- The answer is `syncedLyrics`, an LRC string (`[mm:ss.xx]line`) which is parsed into `{ text, startTimeMs }`. Search hits whose duration is more than 15s off are refused rather than mis-synced.
- The request carries a `User-Agent` naming the app, as LRCLIB's API etiquette asks. One `AbortController` bounds the whole lookup at 5s; a failure is logged once per track and never thrown.
- A resolved answer is cached per `videoId` (50 tracks) so a replay costs nothing. "LRCLIB has nothing" is cached too; a _failed_ lookup is not, so a replay may retry.

Three rules keep this additive (see `src/component.ts`):

1. **Only timed lyrics are written.** No timed set from LRCLIB means no store write at all — YouTube's static shelf stays exactly as it was, never replaced by an empty panel.
2. **The resolver wins.** Timed lyrics already in the store are left alone, so a real transcript still upgrades what the plugin wrote.
3. **One bounded re-assert.** The resolver can write a static shelf for the same track _after_ the plugin wrote its timed set (a late `browse` response). The plugin restates its timed set once per such write, and at most three writes per track in total, so two writers cannot ping-pong. After that, the last write stands.

## Translation (opt-in)

`translate` is **off** by default. When it is on, the panel translates the whole lyric set with **one** request per track into `targetLang`, right after the lyric set appears:

```
https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=<targetLang>&dt=t&q=<all lines, newline-joined>
```

- The request is made **by the panel document**, not by the app's main process: the panel is where the text is on screen, so it is also where the answer lands. One request per lyric set, never one per line.
- The response is split back into lines. If the mapping is not one-to-one (the service merged or split a line), the panel falls back to the original text and says so in its status line rather than putting the wrong translation next to a line.
- A translated row shows **both** texts: the translation is the primary line, the original sits under it in a smaller, dimmer block. The line highlight covers the whole row. With translation off or skipped, the row is the single original text, unchanged.
- Results are memoised per `(targetLang, line set)` in the panel's `sessionStorage`. A `data:` document has an opaque origin, so Chromium may refuse storage; that only costs a refetch on the next open.
- Translation, target language and known languages are **baked into the panel when it opens** (like every other panel in the app): a changed setting applies on the next open.
- Timed and static lyric sets translate the same way: the panel translates whatever rows it is showing.

### Languages you already speak

`knownLanguages` (lowercase two-letter codes, e.g. `en, es, de`) marks the lyric languages you understand. The source language of a lyric set is only known once an answer is back — the endpoint reports it as the detected source at `[2]` of a `dt=t` response — so the panel still asks once, then looks at that code:

- **Detected source is a known language** → the original rows stay on screen, the translation is not shown, and the status line reads `Already in <code>`. The answer is still remembered, so a later open costs nothing.
- **Anything else** (source not known, or the answer names no source) → the translation renders as the primary line with the original beneath it.

This is what keeps a Spanish track from being "translated" into Spanish-adjacent English when you already read Spanish. It only ever changes what is rendered; the request itself is unchanged.

### Privacy

Turning translation on sends **the lyric text of the track you are playing** to Google's public translate endpoint (`translate.googleapis.com`), from the panel window, over HTTPS. Nothing else is sent: no track id, no account, no cookies of its own. With the setting off (the default) the panel makes no request at all and the lyric text never leaves the machine.

The lyrics lookup is separate and is not translated content: it sends a track's **artist, title and duration** to `lrclib.net` and receives lyrics. No lyric text is ever sent to LRCLIB — it is the endpoint that supplies it. See `docs/PRIVACY.md` for the app-wide policy.

## Settings

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `provider` | `select` | `"lrclib"` | Where timed lyrics come from. LRCLIB is the only implementation. |
| `translate` | `boolean` | `false` | Translate lyrics (sends lyric text to Google Translate). |
| `targetLang` | `string` | `"en"` | Target language tag (`en`, `pt-BR`, `zh-Hans`); validated by the schema. |
| `knownLanguages` | `string` (stored as `string[]`) | `""` (`[]`) | Languages you already understand, comma-separated (`en, es, DE`). Split, lowercased, filtered to two-letter codes, duplicated-collapsed and capped at 8 on the way in; the panel reads the array. |
| `fontSize` | `number` | `14` | Lyric line size in the panel, in whole CSS pixels (10–28, step 1). The original line under a translation renders at 0.8×. Baked in at panel open, like the translation settings. |

## Contract notes

- The panel window's title is the constant `Synced lyrics` (`src/panel.ts`), never the track. The compositor floats panels by matching their exact window title (see `~/.config/hypr/config/windowrules.lua`), so a track name there would stop the lyrics panel from floating. The track and artist render inside the panel header instead.

- The `component` (`src/component.ts`) runs on enable and is the only part that leaves the machine for lyrics: it subscribes to `stateStore`, writes `lyrics` through the same writer seam the core uses, and returns a disposer that unsubscribes it. Nothing is fetched while the plugin is disabled.
- No panel commands: the panel is read-only.
- No imports from the app or from Electron, and no dependency on `@lounge/core`: the plugin's types are structural (`LrclibTrack`, `TimedLine`) so it stays a peer of the kit rather than a client of the core.
- The panel's program (`src/panel-runtime.ts`) is the one module compiled against the DOM lib, because it is serialised into the overlay document with `Function.prototype.toString` and runs there; that is also why the pure helpers it needs (`src/active-line.ts`, `src/translate.ts`) are self-contained functions rather than imports. `src/panel.test.ts` parses the serialised script to keep that honest.
- The lookup itself is split in two: `src/lrclib.ts` (URLs, LRC parsing, pick-a-result — pure) and `src/provider.ts` (the fetch, the deadline, the fallback order — one injected `fetch`). Both are tested without a network.
