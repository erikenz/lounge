# RESEARCH-1 — Delivered core integration layer

Status: complete. This document records what the core integration layer does, the exact wire facts it depends on, and the two corrections that came out of real traffic.

Package: `packages/core` (`@lounge/core`), source-only TypeScript, consumed directly by the app bundle.

## What was built

```
CDP (main process)         parsers                 resolver            store
------------------         -------                 --------            -----
Network.enable       ->   parsePlayer       ->    authority-ordered  ->  reactive
Network.requestWillBe   -> parseNext         ->    now-playing        ->  snapshots
Sent / loadingFinished  -> parseBrowseLyrics ->    state machine      ->  broadcast
        |                                                                    |
        +--> CoverageReport (unwatched /youtubei paths)                      v
                                                                    IPC state snapshot
                                                                    (renderer, overlays)
```

Two seams keep the layer testable and Electron-free:

- `WebContentsLike` + `CdpDebuggerLike`: CDP without importing Electron.
- `VideoEventSource`: playback events (`play`, `pause`, `timeupdate`, `volumechange`, `seeked`, `loadedmetadata`, `durationchange`, `ended`, plus a `freshStart` flag) forwarded by the renderer's preload script. Nothing DOM-shaped crosses the seam.

`createIntegrationCore({ webContentsLike, videoEvents })` wires interceptor, parsers, resolver and store, and is the only writer of the store in production. It returns `{ store, interceptor, stop }`; `stop()` is idempotent.

## CDP network interceptor

Non-negotiables, learned the hard way:

- `Network.enable` must pass `maxPostDataSize: 1_000_000`. The default (`0`) silently omits request bodies, and heartbeat bodies are the authoritative playback signal. Losing them loses the whole correction mechanism.
- Request bodies are read at `Network.requestWillBeSent`.
- Response bodies are read at `Network.loadingFinished` via `Network.getResponseBody`. Reading at `Network.responseReceived` returns "No data found".
- Response bodies are fetched only for `BODY_ENDPOINTS` — `player`, `next`, `browse`, `get_lyrics`, `get_transcript`. Heartbeats are requests, not responses, so they are captured on the way out and cost nothing on the way back.
- The interceptor keeps a coverage report of `/youtubei/*` paths it did not classify (bounded to 25 distinct paths), plus per-endpoint counts. That is the instrument used to find endpoints we were missing.
- `start()` is idempotent and re-attaches after a debugger detach (navigation). The integration core calls `start()` on every video event for exactly this reason. A second `Debugger.attach` on the same target throws, so there is exactly one interceptor instance per target; fixture recording reuses its sinks instead of attaching its own.

## Endpoints

Classification is pure (`classifyEndpoint(url, requestJson)`) and ordered, because `/youtubei/v1/player/heartbeat` contains `/youtubei/v1/player`:

| Endpoint         | Marker                          | Body read    | Purpose                                  |
| ---------------- | ------------------------------- | ------------ | ---------------------------------------- |
| `heartbeat`      | `/youtubei/v1/player/heartbeat` | request only | authoritative "what is actually playing" |
| `player`         | `/youtubei/v1/player`           | response     | track facts: videoDetails, playability   |
| `next`           | `/youtubei/v1/next`             | response     | queue items, continuation                |
| `browse`         | `/youtubei/v1/browse`           | response     | lyrics (current delivery path)           |
| `get_lyrics`     | `/youtubei/v1/get_lyrics`       | response     | lyrics (legacy/alternate path)           |
| `get_transcript` | `/youtubei/v1/get_transcript`   | response     | transcript; recorded, not yet surfaced   |
| `other`          | any `/youtubei/`                | none         | counted for coverage only                |

Fallback: a URL under `/youtubei/` that matches no marker is classified as `heartbeat` if its request JSON carries a `videoId`, otherwise `other`. Other `/youtubei/v1/*` POSTs therefore do not become noise in the coverage report if they are heartbeats on another path.

The heartbeat body is plain JSON and small:

```json
{ "videoId": "VIDEO_ID", "sequenceNumber": 7 }
```

`heartbeatVideoId(requestJson)` reads `videoId` only. It fires roughly three seconds after a skip and then about once a minute while audio plays.

## Deep-search parsers

Responses change shape without notice, so fields are located by key name at any depth (`deepFindAll`, `deepFind`, `deepFindRecord`), never by a hardcoded response path. Every read is total: typed result or empty, never a throw.

- `parsePlayer` → `{ track, playabilityStatus }` from `videoDetails`-shaped records. Duration prefers numeric `lengthSeconds`, falls back to `parseClockDuration("3:21" / "1:02:03")`. Missing identity → `null`.
- `parseNext(json, url)` → `{ queueItems, isContinuation }`. Queue items come from `playlistPanelVideoRenderer` and the `primaryRenderer` of `playlistPanelVideoWrapperRenderer`; `counterpart` renderers (alternate versions in the row menu) are excluded by object identity. Continuation is detected from `continuation=` in the request URL. Duplicate `videoId`s are collapsed.
- `parseBrowseLyrics` → `{ kind: "timed", lines } | { kind: "static", lyrics } | { kind: "none" }`. Timed lines are collected from every `lyricsData` / `lyricLine`, deduplicated by `(startTimeMs, text)` and sorted ascending. `startTimeMs` is sanitised at parse time: must be finite and non-negative, then rounded to an integer, because the IPC schema demands non-negative integers. Junk timestamps drop the line instead of producing a bad lyric.
- Timed lyrics win over static lyrics when a response carries both.

## Lyrics contract

Unified to a wrapped union, identical in process and on the wire:

```ts
type Lyrics =
  | { kind: "timed"; lines: readonly { text: string; startTimeMs: number }[] }
  | { kind: "static"; text: string }
  | null;
```

`@lounge/ipc`'s `lyricsSchema` is the single source of truth; `@lounge/core`'s type mirrors it verbatim so no mapping layer can drift. Lyrics are cleared when the track changes: they belong to a track, not to the player.

## Authority-ordered now-playing resolver

Strongest signal first:

1. **Heartbeat** (`player/heartbeat` request body). The audio pipeline itself reports `videoId`, so it is the authoritative corrector. It is accepted only if the `videoId` is already known from a recent player fact or the queue — an unknown id is ignored rather than guessed into existence.
2. **Fresh start + duration match.** A `play` event with `currentTime < 1` sets `awaitingDurationMatch`; the video element's `duration` is checked on that event and the next one (metadata may not be loaded yet) against recent player facts, tolerance `|delta| <= 1s`. This resolves a skip in well under a second, treats a repeat-restart as no switch, and ignores prefetches because their durations differ. No candidates yet → stay pending; a heartbeat or anchor may still land.
3. **`/next` first item of a non-continuation response.** A weak anchor, used only when nothing is known yet (`currentVideoId === null`).

**The URL `v` parameter is never consulted.** It updates before the audio switches, so it is always either early or stale. A `player` response is a FACT, never "now playing": it is recorded into a 10-entry facts store (`RECENT_TRACKS_CAPACITY = 10`) and used for playability and duration matching only.

The resolver is clock-free and pure-ish: it consumes events and returns `ResolverEffect[]` (`track`, `playback`, `queue`, `lyrics`, `playability`, `hook-health`). Timestamps are supplied by callers, so the whole scenario matrix runs deterministically. `TrackChangeReason` (`heartbeat`, `duration-match`, `queue-anchor`) is carried on the effect for diagnostics and tests.

Queue handling: a continuation response appends (deduplicated by `videoId`); a non-continuation response replaces. Both are suppressed when the resulting `videoId` signature is unchanged, so a re-render of the same queue never notifies subscribers.

## Reactive store

`createLoungeStore()` — subscribe/emit over immutable typed snapshots (`track`, `playability`, `playback`, `queue`, `lyrics`, `videoHookHealth`). No external state library. `update(patch)` is the single writer seam; it compares slices one level deep and notifies subscribers only when something actually changed, which keeps `timeupdate`-driven updates quiet. The app subscribes once and broadcasts a validated IPC snapshot to every window (music window, debug overlay, later plugin overlays).

## Two fixes from real traffic

Recorded live sessions changed two behaviours. Both are now pinned by tests.

### 1. Empty non-continuation `/next` responses are ignored

Real traffic sends many non-continuation `/next` responses with an empty queue: opening a playlist detail, switching surfaces, browsing. Treating them as a queue replacement wiped a populated queue and dropped the anchor. The resolver now returns no effect for a non-continuation response with zero queue items. A continuation with zero items is also a no-op, because the merge would produce the identical signature.

Before: queue disappeared when the user browsed while a track played. After: queue survives; continuation appends; only a non-empty non-continuation response replaces.

### 2. A description shelf is lyrics only when it attributes its source

Untimed lyrics arrive as `musicDescriptionShelfRenderer`. Editorial shelves — artist blurbs, curated playlist blurbs — use the same renderer and were being mistaken for lyrics. The discriminator is the `footer`, which lyrics shelves fill with `Source: Musixmatch`; editorial shelves carry `moreButton` / `secondSubtitle` and no footer. No content heuristics are applied: any non-empty `footer` qualifies, the first such shelf with non-empty description text wins, and a shelf without a footer is never lyrics.

Order of precedence inside `parseBrowseLyrics`: timed lines → static shelf with footer → `none`.

## Verification

- `packages/core` unit tests: deep-find goldens, all three parsers, recent-track capping, full resolver scenario matrix (initial play, skip forward/back, repeat restart, out-of-order deferred duration match, prefetch, continuation, lyrics timed/static/none/cleared, heartbeat correction/verification/ queue-only/unknown/nested body, playability, hook health, idempotent stop), store semantics, interceptor lifecycle against a fake CDP transport.
- `packages/testing` integration matrix drives the real core through a fake CDP transport and asserts every snapshot against `@lounge/ipc`'s `stateSnapshotSchema`.
- Hand-written synthetic fixtures (`packages/core/fixtures`) prove shape resilience; real recorded fixtures (`packages/testing/fixtures/recorded`) are local-only and gitignored. See `docs/DECISIONS.md`.

## Known limits

- `get_transcript` is the timed-lyrics path: its cues are parsed into `lyrics: { kind: "timed", lines }` and rendered live by the `synced-lyrics` panel (the row above predates this).
- Playback state depends on the renderer video hook; `videoHookHealth` (and its `reason`) is what the UI shows when the hook is missing.
- Coverage counts are diagnostics, not a contract. Unwatched paths are how new endpoints get discovered.
- Shape resilience is a mitigation, not immunity: a YouTube change that removes a key name entirely still needs a parser change, which is why the fixture corpora and the recorded-traffic workflow exist.
