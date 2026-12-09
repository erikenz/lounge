# @lounge/core

Integration layer for Lounge, an Electron shell around YouTube Music.

## Non-negotiables

- **No DOM coupling.** This package never parses YouTube markup, CSS selectors or Polymer internals (`__dataHost`, `ytmusic-*`, `#progress-bar`, `querySelector`, `document.*` are all forbidden here). YouTube state comes exclusively from the CDP network layer; playback state comes exclusively from standard HTML video element events forwarded by the renderer.
- **No Electron import.** The app injects `webContents`-shaped objects (`WebContentsLike`) and a `VideoEventSource`. Everything here is unit-testable without Electron.
- **Shape resilience.** Fields are located by key name deep inside responses (`deepFindAll`), never by hardcoded response paths.

## Modules

| Module                  | Responsibility                                                                                                                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cdp/interceptor`       | CDP 1.3 interceptor: `Network.enable` with `maxPostDataSize: 1_000_000`, request bodies at `requestWillBeSent`, response bodies at `loadingFinished`, coverage counting for unwatched `/youtubei/*` traffic |
| `cdp/endpoints`         | Pure endpoint classification (`player`, `next`, `browse`, `get_lyrics`, `get_transcript`, `heartbeat`, `other`)                                                                                             |
| `deep-find`             | `deepFindAll` / `deepFind` / `deepFindRecord`: the resilience mechanism                                                                                                                                     |
| `parse/*`               | `parsePlayer`, `parseNext`, `parseBrowseLyrics` — typed results or empty, never throwing                                                                                                                    |
| `resolve/recent-tracks` | Facts store: last 10 player responses, duration lookup                                                                                                                                                      |
| `resolve/resolver`      | Now-playing state machine (authority order below)                                                                                                                                                           |
| `state/store`           | Tiny subscribe/emit store with immutable typed snapshots                                                                                                                                                    |
| `integration-core`      | Wires interceptor + parsers + resolver + store; single writer                                                                                                                                               |

## Now-playing authority order

1. `player/heartbeat` request bodies (`{"videoId","sequenceNumber"}`) — report the audio that is actually playing. Authoritative corrector.
2. Fresh start (`play` with `currentTime < 1`) + duration match against recent player facts (tolerance ≤ 1s). Duration is read on the event after `play` because metadata may not be loaded at `play` time. This resolves skips in under a second, treats repeat-restarts as no switch, and ignores prefetches whose durations differ.
3. First queue item of a NON-continuation `/next` response — weak anchor, only used when nothing else is known.

The URL `v` parameter is never consulted: it updates before the audio switches. Player responses are recorded as FACTS and never treated as "now playing".

## Module format decision

This package is **TypeScript source consumed directly**:

- `"type": "module"`, `exports: { ".": "./src/index.ts" }`.
- Apps consume it through Bundler-style resolution (Vite / electron-vite), the same resolution the root `tsconfig.base.json` uses (`moduleResolution: "Bundler"`).
- `build` is therefore a no-op passthrough that prints a note; Turbo still gates `build` on lint → typecheck → test. If a downstream consumer ever needs emitted JS, add `tsup`/`tsgo` emit and repoint `exports`, but nothing here requires it.

## Scripts

```bash
pnpm -F @lounge/core lint       # ultracite check
pnpm -F @lounge/core typecheck  # tsgo --noEmit
pnpm -F @lounge/core test       # vitest run
pnpm -F @lounge/core build      # no-op (source-only package)
```

## Tests

`fixtures/` holds hand-written synthetic InnerTube payloads (2–3 shape variants per parser) that prove deep-search resilience. Test suites cover `deepFindAll` goldens, all three parsers, recent-tracks capping, the full resolver scenario matrix (initial play, skip forward/back, repeat restart, prefetch, continuation, lyrics timed/static/none, heartbeat correction), store semantics, the interceptor lifecycle against a fake CDP transport, and end-to-end wiring through `createIntegrationCore`.
