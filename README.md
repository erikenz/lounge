# Lounge

A privacy-first Electron shell for [YouTube Music](https://music.youtube.com). Lounge adds what a browser tab
cannot — precise volume, global media keys, a now-playing panel, per-channel defaults — without touching the
page's DOM, without a server, and without telemetry.

- **No accounts, no backend, no analytics.** Everything Lounge stores lives on your machine and is yours to
  delete. See [docs/PRIVACY.md](docs/PRIVACY.md).
- **The page stays the page.** YouTube Music loads as it does in a browser; Lounge never injects markup, CSS or
  selectors into it. Data comes from the page's own network traffic instead (see below).
- **First-party plugins only.** The plugins under [`plugins/`](plugins) ship with the app and are reviewed like
  app code. Nothing is fetched or executed at runtime.

## Features

**Now-playing integration.** The main process attaches the Chrome DevTools Protocol to the music window and
intercepts the page's InnerTube traffic — `player`, `next`, `browse`, `get_lyrics`, `get_transcript` responses
and `player/heartbeat` requests. Track facts, queue, lyrics and play state are derived from those payloads, not
from DOM scraping, so a YouTube redesign that does not change the wire format is not a Lounge bug. A
responsibility-ordered resolver turns the streams into one authoritative now-playing state.

**Reactive store.** The integration core is the only writer of `@lounge/store`; plugins and UI subscribe to
immutable snapshots and receive broadcasts over IPC. No component reaches behind the store's writer seam.

**Eight first-party plugins**, each one small enough to read in a sitting:

| Plugin | What it does |
| --- | --- |
| [`precise-volume`](plugins/precise-volume) | 0.01-step volume slider with a numeric readout in its own overlay window, remembering the level you left it at. |
| [`skip-clipboard`](plugins/skip-clipboard) | Copies `title — author` of the current track and keeps a small local skip list. |
| [`channel-defaults`](plugins/channel-defaults) | Remembers a volume per channel and applies it whenever that channel comes up. |
| [`volume-step`](plugins/volume-step) | Nudges the volume by a fixed step and shows where it landed. |
| [`shortcuts`](plugins/shortcuts) | Global media keys for play/pause, next and previous. |
| [`adblocker`](plugins/adblocker) | Blocks a short, conservative list of ad and tracker request patterns — never a media request. |
| [`picture-in-picture`](plugins/picture-in-picture) | One panel button that asks the page's `<video>` element for picture-in-picture. |
| [`playback-speed`](plugins/playback-speed) | Five speed presets, plus a default rate applied to every track. |

**Settings UI** (`Ctrl+,`, or `Cmd+,` on macOS) for app and per-plugin configuration. Plugin config lives under
`plugins.<id>`, is validated against the plugin's schema on write, and is the only supported configuration path
for a plugin.

**Debug overlay** (`LOUNGE_DEBUG_STATE=1`) — a local window showing the current state snapshot, the interpreter's
endpoint coverage and the parser outputs, without leaving the app.

**Fixture recorder** (`lounge-record`, from `tools/fixture-recorder`) — records real InnerTube traffic as JSON
fixtures so the parsers are tested against real responses. Recordings are redacted, gitignored and local-only;
see [DECISIONS.md entry 6](docs/DECISIONS.md).

## Development quickstart

Requirements: **Node >= 22** (CI pins 22; development is done on 26) and **pnpm 12** (the repo pins
`pnpm@12.23.0` via `packageManager`).

```bash
pnpm install
pnpm turbo lint typecheck test build   # the same gate CI runs
pnpm -F lounge-music start             # run the built app
```

Useful flags and run modes:

| Env / flag | Effect |
| --- | --- |
| `LOUNGE_DEBUG_STATE=1` | Opens the debug overlay next to the music window. |
| `LOUNGE_SETTINGS=1` | Opens the settings window on launch (same as `Ctrl+,`). |
| `LOUNGE_RECORD_FIXTURES=<dir>` | Records InnerTube traffic into `<dir>`. Set by `lounge-record`, not usually by hand. |

For tooling, the app exposes a remote debugging port on **9223**, so external tools can attach a CDP session to
the music window the same way the app's own interceptor does.

`pnpm turbo e2e` exists as a task but is not yet wired into CI — see [DECISIONS.md entry 10](docs/DECISIONS.md).

### The app exits instantly, with no window and no error

Your shell exports `ELECTRON_RUN_AS_NODE`, which makes the Electron binary run as plain Node — `app` is
undefined and the process dies before anything is drawn. Several terminals set it (T3 Code's does). The `dev`
and `start` scripts unset it for you; a packaged AppImage launched from such a shell needs it removed by hand:

```bash
env -u ELECTRON_RUN_AS_NODE ./Lounge\ Music.AppImage
```

## Packaging

```bash
pnpm -F lounge-music dist       # AppImage + deb + pacman into apps/music/release/
pnpm -F lounge-music dist:dir   # unpacked directory, for smoke-testing
```

Artifacts and `SHA256SUMS` ship with detached GPG signatures (`.sig`) added by CI — see
[Verifying release downloads](#verifying-release-downloads). A release whose assets carry no `.sig` files was
built without the signing key and is unsigned; nothing in the release body asserts either way. Releases are
produced by pushing a `v*` tag, which runs the full turbo gate before packaging and uploads the artifacts to a
GitHub release — see [`.github/workflows/release.yml`](.github/workflows/release.yml).

## Security model

- The music window is a sandboxed renderer with `contextIsolation` on and `nodeIntegration` off; no Node API is
  reachable from the loaded page.
- Lounge does not inject scripts, styles or markup into the page, and does not read or write its DOM. The only
  privileged channel is the preload script's narrow, typed message surface.
- YouTube data is read with CDP network interception, in-process and local-only. Nothing observed is forwarded,
  replayed or uploaded.
- Plugins are first-party, in-repo and bundled at build time. There is no dynamic loading, no registry and no
  download-at-runtime path.
- Plugin configuration goes through `ctx.get` / `ctx.set` only, validated against the plugin's schema; direct
  store or file access from a plugin is a contract violation.
- Dependencies are installed through the workspace lockfile with a supply-chain policy (minimum release age,
  exotic-subdep blocking, no downgrades).

One narrow exception exists and is always labelled: a plugin may declare `capabilities: { dom: true }`, which means
it injects into the YouTube Music page. Declaring gates nothing — it changes what the user is told. Such a plugin
carries a warning in the settings window, needs a confirmation on every enable, and is marked as injecting in
[plugins/README.md](plugins/README.md). It is the most fragile kind of plugin here: the page's DOM is not a contract,
so an injected plugin is more likely to break when YouTube changes. That cost is accepted and documented in
[docs/DECISIONS.md](docs/DECISIONS.md) (entry 12); first-party in-repo plugins remain the only plugins.

## Documentation

- [docs/RESEARCH-1.md](docs/RESEARCH-1.md) — the core integration layer and the exact wire facts it relies on.
- [docs/RESEARCH-2.md](docs/RESEARCH-2.md) — upstream YouTube Music's plugin system, and why Lounge's differs.
- [docs/DECISIONS.md](docs/DECISIONS.md) — every architecture decision, what it costs and what would revisit it.
- [docs/PRIVACY.md](docs/PRIVACY.md) — what is stored, where, and what is never sent.
- [plugins/README.md](plugins/README.md) — how to write a plugin against `@lounge/plugin-kit`.

## Licence

[MIT](LICENSE).

## Verifying release downloads

Release artifacts and `SHA256SUMS` are GPG-signed by Lounge Releases.
The signing key is published on `keyserver.ubuntu.com` — fingerprint
`D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68` (always check the fingerprint
matches before trusting the key). Verify:

```sh
gpg --keyserver hkps://keyserver.ubuntu.com \
  --recv-keys D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68
gpg --verify SHA256SUMS.sig
sha256sum -c SHA256SUMS
```
