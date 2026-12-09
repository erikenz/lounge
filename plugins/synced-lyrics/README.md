# `synced-lyrics`

Lyrics that follow the music, with the current line highlighted, plus an optional translation into a language you pick.

## Where the lyrics are shown

`display` picks the surface. The two page surfaces apply immediately (see "Switching surface while it runs"); everything else is read on enable like every other setting:

| `display`         | Surface                                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"tab"` (default) | Inside YouTube's own **LYRICS tab** (`src/page.ts`, `src/layer-runtime.ts`): the layer is a child of the tab's content container, so nothing else on the page is covered, and the lyrics disappear with the tab. A picker on top switches between our timed rows and YouTube's own text. |
| `"page"`          | The fixed box: a translucent layer on the right of the video. Nothing floating over the queue tab, but it does sit on top of the page. Also where tab mode falls back to.                                                                                                                |
| `"window"`        | The original OS overlay panel (`src/panel.ts`, `src/panel-runtime.ts`), a `data:` document in a window you can move and float.                                                                                                                                                           |

The in-page layer is one self-contained script injected through `ctx.inject.page` — the plugin's only sanctioned way into the page. It creates `<div id="lounge-lyrics">` plus one `<style data-lounge="lyrics">` and removes both on teardown. Its only reads are `document.querySelector("video").currentTime`, which is how the highlight follows the music without the app pushing a position sixty times a second, and the structure it anchors into. A `MutationObserver` on `document.body` asks one question — is my node still there? — and rebuilds the layer after the page removes it on a re-render or a navigation.

### Anchoring into the lyrics tab

The tab content container is found by selector (`#tab-renderer`, with `ytmusic-tab-renderer` as the wider net) and YouTube says which tab it is showing in that container's `page-type` attribute: `MUSIC_PAGE_TYPE_TRACK_LYRICS` while the LYRICS tab is the selected one. That attribute — plus the tab buttons' own `aria-selected` — is all the layer reads about the page's state; playback comes from the `<video>` element alone.

- **Tab selected** → the node is appended to the container and fills it (`height:100%`), with its own picker row on top and its own scrolling list.
- **Another tab selected** (the container is showing the queue) → the node stays where it is and hides, so the queue and the comments are never covered.
- **A track change replaces the container's children** → the 200ms clock re-appends the node; the observer covers the case where it is removed entirely.
- **Full page load (F5)** → the app's seam re-runs the last script. The container appears later, so the layer stays hidden until it can anchor rather than flashing a box over the page.
- **The pane is gone while the LYRICS tab is selected** → that is a YouTube restructure, not a slow page: after ~3s the layer falls back to the fixed box and logs one warning. It moves back into the tab as soon as a pane appears again.

### The picker, and hiding YouTube's own lyrics

Two pills in the tab: **Synced** (our rows) and **YouTube** (their text). The default is Synced when the lyric set is timed and YouTube otherwise — a static set is something YouTube already renders perfectly. A pick belongs to the track that was playing when it was made.

"Synced" hides YouTube's shelf with **one CSS rule in our own stylesheet** (`#tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]>:not(#lounge-lyrics)`), never with inline styles on their nodes: YouTube's own tab switch rewrites those inline styles, so patching them would neither hold nor restore exactly. Removing our style node is the restore, and the pane's children are never modified — the layer tests assert that.

### The pop-out button

`⧉` in the picker asks the app for the floating window. The page has exactly one way back to the main process — the preload bridge (`window.lounge`) — so the click sends the generic `plugin-command`/`set-config` that writes `display=window`, and the component (which re-reads `display` once a second) tears the layer down and opens the panel. Switching `display` back in the settings closes that panel and installs the in-page layer again, without a disable/enable cycle.

Everything the layer draws is computed in the **main process** and shipped as one JSON payload: the finished rows, their translations, the status line, the font size and the surface. The injected script is a pure renderer plus the video clock, which is what keeps it outside the page's CSP entirely (see the translation note below).

## What it shows

The app has most of the lyrics already: the integration core turns YouTube's timed transcript cues into `lyrics: { kind: "timed", lines: [{ text, startTimeMs }] }` and a description shelf into `{ kind: "static", text }`. The panel subscribes to the `state-snapshot` push every window gets and renders whatever is in `state.lyrics`:

| `state.lyrics`    | Panel                                                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `null`            | "No lyrics".                                                                                                                                        |
| `{kind:"static"}` | The text as one scrollable block, nothing highlighted.                                                                                              |
| `{kind:"timed"}`  | One row per line; the line whose `startTimeMs` has passed (the last one at or before `playback.currentTime`) is highlighted and scrolled into view. |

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

`translate` is **off** by default. When it is on, the whole lyric set is translated with **one** request per track into `targetLang`, right after the lyric set appears:

```
https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=<targetLang>&dt=t&q=<all lines, newline-joined>
```

- **Who makes the request depends on the surface.** The overlay panel (`display=window`) fetches it from the panel document: a `data:` origin with no CSP, so that is free. The in-page layer cannot: it runs inside YouTube's page, whose `Content-Security-Policy` does not allow `translate.googleapis.com`. The main process therefore translates for the in-page surfaces (`display=tab` and `display=page`, `src/translate-source.ts`) and ships the finished rows, so the injected script never performs a request at all. In both cases it is one request per lyric set, never one per line.
- The response is split back into lines. If the mapping is not one-to-one (the service merged or split a line), the panel falls back to the original text and says so in its status line rather than putting the wrong translation next to a line.
- A translated row shows **both** texts: the translation is the primary line, the original sits under it in a smaller, dimmer block. The line highlight covers the whole row. With translation off or skipped, the row is the single original text, unchanged.
- Results are memoised per `(targetLang, line set)`: in the main process's bounded map for the in-page layer (50 sets), and in the panel's `sessionStorage` for the overlay window. A `data:` document has an opaque origin, so Chromium may refuse storage; that only costs a refetch on the next open.
- Translation, target language and known languages are **baked in when the plugin enables** (like every other setting in the app): a changed value applies on the next disable/enable cycle, and the panel re-opens with it.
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

| Key              | Type                            | Default     | Meaning                                                                                                                                                                                                           |
| ---------------- | ------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `display`        | `select`                        | `"tab"`     | Where the lyrics live: `tab` (inside YouTube's lyrics tab), `page` (the fixed box over the page) or `window` (the floating overlay panel). Changing it while the plugin runs moves the lyrics to the new surface. |
| `provider`       | `select`                        | `"lrclib"`  | Where timed lyrics come from. LRCLIB is the only implementation.                                                                                                                                                  |
| `translate`      | `boolean`                       | `false`     | Translate lyrics (sends lyric text to Google Translate).                                                                                                                                                          |
| `targetLang`     | `string`                        | `"en"`      | Target language tag (`en`, `pt-BR`, `zh-Hans`); validated by the schema.                                                                                                                                          |
| `knownLanguages` | `string` (stored as `string[]`) | `""` (`[]`) | Languages you already understand, comma-separated (`en, es, DE`). Split, lowercased, filtered to two-letter codes, duplicated-collapsed and capped at 8 on the way in; the panel reads the array.                 |
| `fontSize`       | `number`                        | `14`        | Lyric line size in the panel, in whole CSS pixels (10–28, step 1). The original line under a translation renders at 0.8×. Baked in at panel open, like the translation settings.                                  |

## Contract notes

- One `component` in `src/index.ts` wires the two main-process halves and hands back one disposer: `src/component.ts` owns the LRCLIB lookup and only _writes_ the store, `src/page.ts` owns the in-page layer and only _reads_ it. `display=window` starts the second one as a no-op and opens the overlay panel instead, so the old surface is unchanged. The kit's config store has no subscriber, so the component re-reads `display` on a one-second interval and rebuilds the layer or opens/closes the panel when it moves.
- The layer's page globals are its public contract with the app seam: `__loungeLyricsState` (the handle a re-injection adopts), `__loungeLyricsInstalled` (the idempotency guard), `__loungeLyricsData` (the payload slot a newer script writes) and `__loungeLyricsTeardown` (what the plugin runs on disable). Every injection carries the whole program — install-if-needed plus payload — because the app's seam re-runs the last script after a full page load, and teardown is injected as a script too so that memory ends up holding the uninstaller rather than a re-installer.
- The panel window's title is the constant `Synced lyrics` (`src/panel.ts`), never the track. The compositor floats panels by matching their exact window title (see `~/.config/hypr/config/windowrules.lua`), so a track name there would stop the lyrics panel from floating. The track and artist render inside the panel header instead.

- The `component` (`src/component.ts`) runs on enable and is the only part that leaves the machine for lyrics: it subscribes to `stateStore`, writes `lyrics` through the same writer seam the core uses, and returns a disposer that unsubscribes it. Nothing is fetched while the plugin is disabled.
- No panel commands: the panel is read-only.
- No imports from the app or from Electron, and no dependency on `@lounge/core`: the plugin's types are structural (`LrclibTrack`, `TimedLine`) so it stays a peer of the kit rather than a client of the core.
- Two modules are compiled against the DOM lib because they are serialised with `Function.prototype.toString` and run in a page: `src/panel-runtime.ts` (the overlay document) and `src/layer-runtime.ts` (YouTube's world). That is also why the helpers they share (`src/active-line.ts`, `src/translate.ts`, `src/row-view.ts`, `src/picker.ts`) are self-contained functions rather than imports — a row has to look and translate the same in both, and the picker's pill and pop-out have to live outside the installer to be unit-testable. `src/panel.test.ts` and `src/layer-runtime.test.ts` run the serialised source against a fake document (`src/test-support/`), which is what keeps the serialising honest.
- The layer tests execute the exact string `renderLyricsPageScript` produces, on a fake watch page built the way YouTube builds one (tab buttons with `aria-selected`, one `#tab-renderer` whose children swap per tab): idempotency, re-attach after the page removes the node, the video-clock highlight, static and missing lyrics, a teardown that leaves no node, style or global behind, and — for tab mode — the anchor, the picker both ways, the hide rule appearing and disappearing, the untouched shelf, the fallback and its single warning.
- The lookup itself is split in two: `src/lrclib.ts` (URLs, LRC parsing, pick-a-result — pure) and `src/provider.ts` (the fetch, the deadline, the fallback order — one injected `fetch`). Both are tested without a network.
