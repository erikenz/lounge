# `synced-lyrics`

A lyrics panel that follows the music, with the current line highlighted, plus an optional translation into a language you pick.

## What it shows

The app already has the lyrics: the integration core turns YouTube's timed transcript cues into `lyrics: { kind: "timed", lines: [{ text, startTimeMs }] }` and a description shelf into `{ kind: "static", text }`. The plugin owns no data path of its own — it subscribes to the `state-snapshot` push every window gets and renders it:

| `state.lyrics` | Panel |
| --- | --- |
| `null` | "No lyrics". |
| `{kind:"static"}` | The text as one scrollable block, nothing highlighted. |
| `{kind:"timed"}` | One row per line; the line whose `startTimeMs` has passed (the last one at or before `playback.currentTime`) is highlighted and scrolled into view. |

The highlight moves only when the active line changes, and the rows are rebuilt only when the lyric set itself changes: a snapshot arrives on every playback tick, so anything else would fight the scroll position several times a second.

## Translation (opt-in)

`translate` is **off** by default. When it is on, the panel translates the whole lyric set with **one** request per track into `targetLang`, right after the lyric set appears:

```
https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=<targetLang>&dt=t&q=<all lines, newline-joined>
```

- The request is made **by the panel document**, not by the app's main process: the panel is where the text is on screen, so it is also where the answer lands. One request per lyric set, never one per line.
- The response is split back into lines. If the mapping is not one-to-one (the service merged or split a line), the panel falls back to the original text and says so in its status line rather than putting the wrong translation next to a line.
- Results are memoised per `(targetLang, line set)` in the panel's `sessionStorage`. A `data:` document has an opaque origin, so Chromium may refuse storage; that only costs a refetch on the next open.
- Translation and language are **baked into the panel when it opens** (like every other panel in the app): a changed setting applies on the next open.

### Privacy

Turning translation on sends **the lyric text of the track you are playing** to Google's public translate endpoint (`translate.googleapis.com`), from the panel window, over HTTPS. Nothing else is sent: no track id, no account, no cookies of its own. With the setting off (the default) the panel makes no request at all and the lyric text never leaves the machine. See `docs/PRIVACY.md` for the app-wide policy; this is the one feature in the app that sends content anywhere.

## Settings

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `translate` | `boolean` | `false` | Translate lyrics (sends lyric text to Google Translate). |
| `targetLang` | `string` | `"en"` | Target language tag (`en`, `pt-BR`, `zh-Hans`); validated by the schema. |

## Contract notes

- No `component`: nothing runs until the panel exists, and nothing reacts to playback besides the panel's own rendering.
- No panel commands: the panel is read-only.
- No imports from the app or from Electron. The panel's program (`src/panel-runtime.ts`) is the one module compiled against the DOM lib, because it is serialised into the overlay document with `Function.prototype.toString` and runs there; that is also why the pure helpers it needs (`src/active-line.ts`, `src/translate.ts`) are self-contained functions rather than imports. `src/panel.test.ts` parses the serialised script to keep that honest.
