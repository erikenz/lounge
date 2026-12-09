# @lounge/fixture-recorder

CLI that records **real YouTube Music network traffic** and stores it as JSON fixtures, so the parsers in `@lounge/core` can be tested against responses that actually came off the wire instead of hand-written guesses.

The CLI does not intercept anything itself. It launches the app with `LOUNGE_RECORD_FIXTURES=<dir>` set; the app's main process attaches its CDP network interceptor and writes one JSON file per watched InnerTube request.

## Usage

```bash
# from the repo root
pnpm -F lounge-music build          # the CLI launches the built bundle
pnpm -F @lounge/fixture-recorder record

# or call the binary directly
pnpm exec lounge-record --duration 90
```

Options:

| Flag             | Default                              | Meaning                                               |
| ---------------- | ------------------------------------ | ----------------------------------------------------- |
| `--out <dir>`    | `packages/testing/fixtures/recorded` | Where fixtures are written (relative to cwd).         |
| `--app <path>`   | `apps/music`                         | Electron app directory, must contain `package.json`.  |
| `--duration <s>` | unset                                | Stop automatically after N seconds, else run till ^C. |
| `-h`, `--help`   | —                                    | Usage text.                                           |

Anything invalid (unknown flag, missing value, non-positive duration) exits with code `2` and prints the usage text. A leak found in the recording exits with code `1`.

## Spawn strategy

The CLI executes the Electron binary directly, passing the app directory as the single argument:

```text
<app>/node_modules/electron/dist/electron <app>
```

Electron resolves the app through `<app>/package.json`'s `main` field (`apps/music` → `out/main/index.js`), so the child process being watched is the real app — no `electron-vite dev` server, no extra process tree to babysit. The binary is located on disk (`existsSync`) rather than imported, which keeps `electron` out of this package's dependency list. Spawn is injectable, so the launch contract is unit-tested with a fake spawn.

One detail is load-bearing: **`ELECTRON_RUN_AS_NODE` is deleted from the child environment.** Terminal setups that export `ELECTRON_RUN_AS_NODE=1` make Electron behave as plain Node, so the app never opens a window and crashes on its first Electron import. `buildChildEnv` strips it and sets `LOUNGE_RECORD_FIXTURES` to the absolute output directory.

## What gets recorded

One file per watched `/youtubei` request, named in arrival order, shaped like:

```json
{
  "url": "...",
  "requestJson": { "...": "..." },
  "responseJson": { "...": "..." }
}
```

Watched endpoints:

- `player` (`/youtubei/v1/player`) — track metadata, streaming data
- `heartbeat` (`/youtubei/v1/player/heartbeat`) — authoritative "now playing"
- `next` (`/youtubei/v1/next`) — queue and watch-next content
- `browse` (`/youtubei/v1/browse`) — library, playlist and artist pages
- `get_lyrics` (`/youtubei/v1/get_lyrics`) — synced lyrics
- `get_transcript` (`/youtubei/v1/get_transcript`) — timed transcript

At the end of a session the CLI lists what landed on disk, counts each endpoint and prints a coverage hint for anything missing — plus the hint about how to produce it (e.g. open the lyrics tab to capture `get_lyrics`).

## Redaction guarantee

`Authorization` and `Cookie` header **values** are redacted by the app before anything is written.

Defense in depth: after the app exits, the CLI rescans every recorded file for any surviving `Authorization`/`Cookie` header value (case-insensitive, at any depth) via `scanRecordedFiles(dir)`. If one is found it prints a `SECURITY` block naming the file and JSON path, and exits non-zero. Malformed JSON is reported as a warning instead of crashing the run.

Fixtures are therefore safe to commit — but they are still your account's view of YouTube Music, so check them before sharing.

## Fixture destination

Default output is `packages/testing/fixtures/recorded` (resolved against the repo root). Recorded files are consumed as test inputs by `@lounge/core`; keep the directory flat and the filenames ordering-stable.

## Requirements

- The app must be built: `pnpm -F lounge-music build`.
- The `LOUNGE_RECORD_FIXTURES` wiring must be present in `apps/music`. If the app exits without writing anything, the CLI prints `recording flag not honored — check apps/music wiring` instead of failing.
- **You must be logged into YouTube Music in the window that opens.** Recording needs a signed-in session; agents cannot log in, so a human has to complete sign-in once (the Electron profile persists between runs).
- Node >= 22.18 (the CLI is TypeScript executed via Node's built-in type stripping; imports carry explicit `.ts` extensions).

## Scripts

```bash
pnpm -F @lounge/fixture-recorder lint       # ultracite check
pnpm -F @lounge/fixture-recorder typecheck  # tsgo --noEmit
pnpm -F @lounge/fixture-recorder test       # vitest run
pnpm -F @lounge/fixture-recorder build      # no-op (sources run directly)
```
