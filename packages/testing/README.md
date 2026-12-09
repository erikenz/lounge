# @lounge/testing

Fixture infrastructure and the integration test matrix for Lounge, an Electron shell around YouTube Music.

This package is test-only: it consumes `@lounge/core`, `@lounge/ipc` and `@lounge/store` as workspace source, drives the real resolver/parsers/interceptor through a fake CDP transport, and asserts the store snapshots those packages produce. It imports no Electron and no DOM API.

## Layout

```
fixtures/
  player/    canonical videoDetails, frameworkUpdates + deep arrays, prefetch
  next/      initial queue (renderer + wrapper/counterpart), continuation,
             non-continuation refresh, deep-nested
  browse/    timed lyrics, static description shelf, no lyrics, get_transcript
  heartbeat/ plain body, queue-only body, nested-videoId body
src/
  fixtures.ts              loadFixture / loadFixtureJson + typed fixture shapes
  support/harness.ts       fake CDP transport + createIntegrationCore wiring
  support/urls.ts          real InnerTube URLs used by the scenarios
  support/wire.ts          core domain -> @lounge/ipc wire payload mapping
  support/network-events.ts  typed interceptor event builders
```

`loadFixture(name)` returns the narrow, typed view a scenario asserts on; `loadFixtureJson(name)` returns the same cached bytes as plain `JsonValue`, which is what the shape-tolerant parsers take. Both are exported from the package root so other packages and tools can reuse the exact same fixtures.

## Suites

| File                        | What it pins                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fixtures.test.ts`          | The intent of every fixture (player facts, queue order, counterpart exclusion, lyric sorting, heartbeat id extraction)                                                                                                                                                                                                                                                            |
| `resolver-matrix.test.ts`   | The full now-playing scenario matrix: queue anchor, prefetch-is-not-playback, skip forward/back, repeat restart, deferred out-of-order duration match, heartbeat correction/verification/queue-only/unknown/nested-body, continuation append vs replace, lyrics timed/static/none/transcript/cleared, playability and hook-health propagation, authority reasons, idempotent stop |
| `contracts.test.ts`         | Every scenario snapshot validates against `@lounge/ipc`'s `stateSnapshotSchema`; video events map onto `videoEventSchema`                                                                                                                                                                                                                                                         |
| `store-integration.test.ts` | Consumer-side smoke checks: config round-trip through a temp dir, `migrateConfig` chain, plugin storage isolation, exported-API drift                                                                                                                                                                                                                                             |

## Wire contract notes

`toWireSnapshot` / `toWireLyrics` exist because the wire payload is not always the in-memory value:

- Lyrics are a pass-through: `@lounge/core`'s `Lyrics` mirrors `@lounge/ipc`'s `lyricsSchema` verbatim (`{ kind: "timed", lines }` | `{ kind: "static", text }` | `null`).
- `playback.volume` is clamped into `0..1`, and read-only arrays are copied because the wire schema deals in mutable arrays.

That identity is asserted explicitly in `contracts.test.ts` (fixture `browse/lyrics-timed`, which validates as-is and maps through `toWireLyrics` unchanged). No field in the snapshot disagrees with the schema.

`toWireVideoEvents` folds core-only event types onto the wire union (`ended` → `pause`, `durationchange` → `loadedmetadata`), splits a `freshStart` flag into its own wire event, clamps `volume` into `0..1`, and drops the resolver's internal `at` timestamp, which never crosses the process boundary.

## Scripts

```bash
pnpm -F @lounge/testing lint       # ultracite check
pnpm -F @lounge/testing typecheck  # tsgo --noEmit
pnpm -F @lounge/testing test       # vitest run
pnpm -F @lounge/testing build      # no-op (test infrastructure)
```

Turborepo gates `build` on lint → typecheck → test, so `pnpm turbo lint typecheck test build --filter=@lounge/testing` runs the whole chain plus the dependency packages' own checks.
