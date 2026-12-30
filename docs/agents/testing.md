# Testing and debugging

How to verify changes to this repo: unit tests for logic, the smoke run for
the real app, and remote debugging when a unit test cannot see the problem.

## The one rule this doc exists for

**A green unit suite does not mean the app works.** Vitest runs through Vite's
SSR transform, which resolves CJS/ESM interop _correctly_ — the real Electron
runtime does not. The auto-update path shipped dead in v0.9.0–v0.10.0 with every
test green, for exactly this reason. After any change that touches launch,
packaging, updater, IPC wiring or anything that only executes in the real app:
run the smoke check (below). It takes seconds and it runs the built app.

## Fast iteration

The turbo gate chains lint → typecheck → test per package. Fine for a final
check, wrong for iterating on one test. Iterate per package instead. The same
commands work on macOS, Windows and Linux; the smoke runner resolves the
platform's Electron binary (`.exe`, `.app/Contents/MacOS/Electron`, or
`dist/electron`) and CI runs typecheck/test/build on macOS and Windows too.

```sh
pnpm -F lounge-music vitest run src/main/transport.test.ts   # one file, ~200ms
pnpm -F @lounge/core test                                    # one package
pnpm turbo lint typecheck test build                         # the CI gate
```

Test layout:

| Package               | What is tested there                                                    |
| --------------------- | ----------------------------------------------------------------------- |
| `packages/core`       | Parsers, resolver, CDP interceptor, store — with recorded JSON fixtures |
| `packages/testing`    | The fixture matrix and the recorded-replay contract                     |
| `packages/ipc`        | Wire schemas, sender trust policy                                       |
| `packages/plugin-kit` | Plugin runtime, settings, overlays                                      |
| `packages/store`      | Persistence, migration                                                  |
| `apps/music`          | Main-process modules and preload DOM code, against hand-built fakes     |
| `plugins/*/*`         | Each plugin's own logic                                                 |
| `tools/*`             | CLI arg parsing and launch contracts (injectable spawn, no GUI)         |

Two deliberate choices that surprise people:

- **No jsdom.** DOM-heavy preload code is tested against per-file hand-built
  fake documents that model exactly the surface the component uses. When a new
  component needs a DOM API the existing fakes do not model, extend the fake —
  do not contort the implementation to avoid the API.
- **Recorded-replay tests skip silently.**
  `packages/testing/src/recorded-replay.test.ts` replays real, personal
  session traffic from `packages/testing/fixtures/recorded/` (gitignored;
  captured by `pnpm -F @lounge/fixture-recorder record`, which requires a human
  to sign into YouTube Music). On a machine without a recording the tests
  skip — so a passing replay suite can have verified nothing. That is
  expected; do not treat it as coverage.

## Smoke: verifying the real app unattended

`LOUNGE_SMOKE=1` makes the app verify its own startup: the music window's
document must finish loading, the renderer must stay alive, and the main
process must hold no unhandled error. It prints **one JSON line on stdout** and
exits with the verdict as its status code. No sign-in, no playback, works
headless under `xvfb-run`, works on packaged builds too.

```sh
pnpm smoke                 # builds the music app, then smokes it (turbo: build → smoke)
pnpm smoke:watch           # builds Lounge Watch, then smokes it (--app apps/watch)
pnpm -F @lounge/smoke-runner smoke   # the runner alone (defaults to apps/music; pass --app apps/watch)
pnpm -F @lounge/smoke-runner smoke -- --settings   # also open the settings dialog
pnpm -F @lounge/smoke-runner smoke -- --debug-state --keep-user-data
```

Runner flags: `--app <dir>`, `--timeout <sec>` (default 90), `--settings`
(`LOUNGE_SETTINGS=1`), `--debug-state` (`LOUNGE_DEBUG_STATE=1`),
`--keep-user-data`. The runner always launches with a disposable
`LOUNGE_USER_DATA`, so a smoke run cannot touch the real login session or
settings.

The report line (written by `apps/music/src/main/smoke.ts`, parsed by
`tools/smoke/src/report-line.ts` — change both together):

```
[lounge-smoke] {"ok":true,"loaded":true,"loadedAtMs":1234,"mainErrors":[],"rendererErrors":[],"rendererCrashes":[]}
```

- `ok` = loaded ∧ no renderer crash ∧ no main errors. Renderer _console
  errors_ are reported as data, not verdict: the YouTube Music page owns most
  of its own scripts, so a page error is not attributable the way a crash is.
  Assert on `rendererErrors` yourself when you need page health.
- Exit codes: 0 pass, 1 fail (including timeout or a missing report), 2 usage.
- The app side: grace window of 5s after first `did-finish-load`, overall cap
  of 60s. Combine with `LOUNGE_SETTINGS=1` to smoke the settings dialog.

## Synced-lyrics E2E (Playwright)

`pnpm -F lounge-music e2e:lyrics` builds the app and runs
`apps/music/e2e/lyrics.e2e.ts` with Playwright's Electron support. It drives
the real LYRICS tab, checks the layer, highlight clock, translations, provider
switch and visible surface, and writes `/tmp/lounge-e2e-lyrics.png`.

Prerequisites: close any running Lounge instance, and use a signed-in YouTube
Music profile (`~/.config/lounge-music`, or `LOUNGE_USER_DATA=<dir>`) with the
`synced-lyrics` plugin enabled and a track playing or queued. The test skips
with a reason when the profile is signed out; `E2E_DEBUG=1` streams page
console output. Playwright owns `e2e/*.e2e.ts`; Vitest owns `src/**/*.test.ts`.

## Remote debugging

The app runs its own CDP interceptor against the YouTube Music page, and
**Chromium allows one debugger client per target** — so an external client
(chrome-devtools MCP, playwright-cli) needs first-class support. Every
**unpackaged** build exposes CDP on 9222 by default (developer builds get
developer affordances; packaged builds never default to an open port). While
the port is on, the app's own interception stays dormant for that session and
the external client owns the page target; it still sees all InnerTube traffic
through its own Network domain, which is usually what you wanted anyway.

```sh
pnpm dev:music   # dev server (watch), CDP on 9222 — nothing extra to pass
pnpm dev:watch   # Lounge Watch instead (same CDP defaults)
LOUNGE_REMOTE_DEBUGGING=0 pnpm dev:music          # opt out
LOUNGE_REMOTE_DEBUGGING_PORT=9333 pnpm dev:music  # different port (also: second concurrent instance)
```

The port must match whatever the external client connects to. For a launch of
the **built** app (no watch server):

```sh
cd apps/music && env -u ELECTRON_RUN_AS_NODE LOUNGE_REMOTE_DEBUGGING_PORT=9222 \
  ./node_modules/.bin/electron . > /tmp/lounge-debug.log 2>&1 &
```

- Launch the **Electron binary directly** for the built app. `pnpm dev:music`/
  `pnpm start:music` go through electron-vite, which spawns Electron and drops
  unknown CLI switches — `--remote-debugging-port` on a wrapper command line
  silently does nothing.
- `LOUNGE_REMOTE_DEBUGGING_PORT` is applied by the main process via
  `app.commandLine.appendSwitch` (with `remote-allow-origins`), so it works
  through any launch path, packaged builds included.
- Wait for Chromium's `DevTools listening on ws://127.0.0.1:<port>/...` line
  on stderr, then connect. The app also logs
  `remote debugging on http://127.0.0.1:<port>/json/version`.
- MCP config that works against it (port must match):
  `"chrome-devtools-lounge": {"command": "npx", "args": ["chrome-devtools-mcp@latest", "--browser-url=http://127.0.0.1:9222"]}`.
  If the MCP cannot evaluate JS, `playwright-cli` against the same endpoint
  is the fallback.
- Headless: `xvfb-run -a` in front of the launch command.
- Attaching to the page target while the interceptor is active fails with
  _"Another debugger is already attached"_ — that is the
  one-client-per-target rule, not a bug.
- Smoke and fixture-recording runs close the default port
  (`LOUNGE_REMOTE_DEBUGGING=0` in their child env, so parallel runs cannot
  collide on 9222); pass `LOUNGE_REMOTE_DEBUGGING_PORT=<n>` if you want CDP
  during a smoke run — an explicit port wins over the enable switch.

## The `LOUNGE_*` switches

All applied by the main process (`apps/music/src/main/index.ts`). No flag
here is set in normal use.

| Flag                            | Builds     | Effect                                                                              |
| ------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `LOUNGE_SMOKE=1`                | all        | Smoke protocol: JSON report + exit code (see above)                                 |
| `LOUNGE_REMOTE_DEBUGGING=0`     | all        | Dev builds expose CDP 9222 by default; this opts out. `=1` opts a packaged build in |
| `LOUNGE_REMOTE_DEBUGGING_PORT`  | all        | Expose the CDP port on an explicit port; wins over the enable switch                |
| `LOUNGE_USER_DATA=<dir>`        | unpackaged | Redirect the user-data directory — isolation for agent runs                         |
| `LOUNGE_SETTINGS=1`             | all        | Open the in-page settings dialog at startup                                         |
| `LOUNGE_DEBUG_STATE=1`          | all        | Open the debug state overlay window                                                 |
| `LOUNGE_FAKE_UPDATE=<version>`  | all        | Preview the update toast/state without contacting GitHub                            |
| `LOUNGE_DEBUG_MENU=1`           | packaged   | Show the dev entries (DevTools, force-reload) in the View menu                      |
| `LOUNGE_RECORD_FIXTURES=<dir>`  | unpackaged | Record InnerTube traffic as JSON fixtures (needs sign-in; agents cannot log in)     |
| `LOUNGE_LOAD_EXTENSIONS=<dirs>` | unpackaged | Load unpacked Chrome extensions into the session                                    |

## Tooling traps

- **Never run `pnpm format` / `ultracite fix` repo-wide.** Its auto-fix
  rewrites code outside the change and breaks unrelated files (twice witnessed
  in one release review). Format only what you touched:
  `pnpm exec oxfmt <files>` from the repo root.
- Lint warnings (e.g. `no-unsafe-type-assertion`) exist across pre-existing
  files; only errors fail the gate. Do not chase warnings in files you did not
  touch.
- The `recorded/` fixture directory and real user data must never be committed;
  both are gitignored on purpose.
