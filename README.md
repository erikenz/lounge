# Lounge

A privacy-first Electron shell for [YouTube Music](https://music.youtube.com). Lounge adds what a browser tab
cannot — precise volume, global media keys, a now-playing panel, per-channel defaults — without rewriting the
page, without a server, and without telemetry.

- **No accounts, no backend, no analytics.** Everything Lounge stores lives on your machine and is yours to
  delete. See [docs/PRIVACY.md](docs/PRIVACY.md).
- **The page stays the page.** YouTube Music loads as it does in a browser; Lounge reads none of its markup,
  CSS or selectors. Data comes from the page's own network traffic instead (see below); the page objects
  Lounge does reach for are standard browser APIs, listed in the [security model](#security-model).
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

**Twelve first-party plugins**, each one small enough to read in a sitting:

| Plugin                                             | What it does                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`precise-volume`](plugins/precise-volume)         | 0.01-step volume slider with a numeric readout in its own overlay window, remembering the level you left it at.          |
| [`skip-clipboard`](plugins/skip-clipboard)         | Copies `title — author` of the current track and keeps a small local skip list.                                          |
| [`channel-defaults`](plugins/channel-defaults)     | Remembers a volume per channel and applies it whenever that channel comes up.                                            |
| [`volume-step`](plugins/volume-step)               | Nudges the volume by a fixed step and shows where it landed.                                                             |
| [`shortcuts`](plugins/shortcuts)                   | Global media keys for play/pause, next and previous.                                                                     |
| [`adblocker`](plugins/adblocker)                   | Blocks a short, conservative list of ad and tracker request patterns — never a media request.                            |
| [`picture-in-picture`](plugins/picture-in-picture) | One panel button that asks the page's `<video>` element for picture-in-picture.                                          |
| [`playback-speed`](plugins/playback-speed)         | Five speed presets, plus a default rate applied to every track.                                                          |
| [`synced-lyrics`](plugins/synced-lyrics)           | Lyrics that follow playback with the current line highlighted, in an in-page layer or its own window.                    |
| [`vim-mode`](plugins/vim-mode)                     | Vim-style keyboard navigation — scroll, jump, hint-focus links and inputs — through a key layer it installs in the page. |
| [`notifications`](plugins/notifications)           | One desktop toast per track change.                                                                                      |
| [`sleep-timer`](plugins/sleep-timer)               | A countdown in its own panel that pauses playback when it reaches zero.                                                  |

**Settings UI** (`Ctrl+,`, or `Cmd+,` on macOS) for app and per-plugin configuration. The _App_ section holds
the update toggle; plugin config lives under `plugins.<id>`, is validated against the plugin's schema on write,
and is the only supported configuration path for a plugin.

**Self-updating AppImage.** Ten seconds after startup a packaged AppImage asks GitHub Releases whether a newer
version exists; if one does, it downloads the difference in the background and installs it when you quit, so the
next launch is the new version without a dialog in front of the track that is already playing. When the download
finishes, a toast in the window's bottom-right corner offers _Restart to update_ and _Changelog_, and the Lounge
menu gains _Restart to update to x.y.z_ — the way back if the toast was dismissed. Nothing restarts on its own.
The check can be turned off in settings (_App → Check for updates on start_); deb and pacman installs update
through the system package manager instead — see [DECISIONS.md entry 13](docs/DECISIONS.md) and
[entry 14](docs/DECISIONS.md).

**About** (Lounge menu) names the running version and links to this repository — the quickest way to confirm
which build you are on.

**Debug overlay** (`LOUNGE_DEBUG_STATE=1`) — a local window showing the current state snapshot, the interpreter's
endpoint coverage and the parser outputs, without leaving the app.

**Fixture recorder** (`lounge-record`, from `tools/fixture-recorder`) — records real InnerTube traffic as JSON
fixtures so the parsers are tested against real responses. Recordings are redacted, gitignored and local-only;
see [DECISIONS.md entry 6](docs/DECISIONS.md).

## Development quickstart

Requirements: **Node >= 22** (CI pins 22; development is done on 26) and **pnpm 12** (the exact
version is pinned via `packageManager` in `package.json`).

```bash
pnpm install
pnpm turbo lint typecheck test build   # the same gate CI runs
pnpm -F lounge-music start             # run the built app
```

Useful flags and run modes:

| Env / flag                     | Effect                                                                                                                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOUNGE_DEBUG_STATE=1`         | Opens the debug overlay next to the music window.                                                                                                                                       |
| `LOUNGE_SETTINGS=1`            | Opens the settings window on launch (same as `Ctrl+,`).                                                                                                                                 |
| `LOUNGE_DEBUG_MENU=1`          | Keeps the DevTools and force-reload entries in the View menu of a packaged build; unpackaged builds always have them.                                                                   |
| `LOUNGE_FAKE_UPDATE=<version>` | Pretends that version was downloaded, so the update toast, the menu entry and the settings line can be previewed. Checks nothing, installs nothing; _Restart_ and _Changelog_ only log. |
| `LOUNGE_RECORD_FIXTURES=<dir>` | Records InnerTube traffic into `<dir>`. Set by `lounge-record`, not usually by hand. Ignored in a packaged build.                                                                       |
| `LOUNGE_LOAD_EXTENSIONS=<dir>` | Comma-separated unpacked Chrome extension directories to load into the music session. Ignored in a packaged build.                                                                      |

There is no remote debugging port: the interceptor attaches the DevTools Protocol in-process
(`webContents.debugger`), so no external CDP client can reach the signed-in session. Traffic is captured instead
with `lounge-record`, which launches the app with `LOUNGE_RECORD_FIXTURES`.

`pnpm turbo e2e` exists as a task but is not yet wired into CI — see [DECISIONS.md entry 10](docs/DECISIONS.md).

### The app exits instantly, with no window and no error

Your shell exports `ELECTRON_RUN_AS_NODE`, which makes the Electron binary run as plain Node — `app` is
undefined and the process dies before anything is drawn. Several terminals set it (T3 Code's does). The `dev`
and `start` scripts unset it for you; a packaged AppImage launched from such a shell needs it removed by hand:

```bash
env -u ELECTRON_RUN_AS_NODE ./lounge-music-x86_64.AppImage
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

The AppImage is named `lounge-music-x86_64.AppImage`, deliberately without a version: the self-updater replaces
that file in place, and it can only do that when the running file's name carries no version — see
[DECISIONS.md entry 13](docs/DECISIONS.md). The deb and pacman packages keep the version in their file name,
because the package manager, not the app, owns replacing them. The in-app updater checks the release feed's
SHA-512, and — once a feed signing key is pinned in `apps/music/src/main/updater.ts` — the feed's own Ed25519
signature (`latest-linux.yml.ed25519`) before it offers the download; with no key pinned it checks only the
checksum and says so in its log. The GPG signatures above are never checked in-app; they are for verifying a
download by hand.

The feed's Ed25519 sidecar is produced by the same release workflow once the repository secret
`ED25519_PRIVATE_KEY` is set. Setting that key up is a maintainer task ([DECISIONS.md entry
17](docs/DECISIONS.md) documents the design; never generate the pair for anyone else, and never commit a
private key):

1. Generate the pair once, on a trusted machine, passphrase-free (CI cannot answer a pinentry prompt):

   ```sh
   openssl genpkey -algorithm ed25519 -out lounge-feed.key
   openssl pkey -in lounge-feed.key -pubout -outform DER | base64 | tr -d '\n'
   ```

2. Put the base64 SPKI string the second command prints into `UPDATE_FEED_PUBLIC_KEY` in
   `apps/music/src/main/updater.ts`.
3. Put the _contents of `lounge-feed.key`_ (the PKCS#8 PEM) into the repository secret `ED25519_PRIVATE_KEY`,
   and keep a backup: the key has no revocation path besides re-pinning, and a leaked key is a re-pin.

## Security model

- The music window is a sandboxed renderer with `contextIsolation` on and `nodeIntegration` off; no Node API is
  reachable from the loaded page.
- **What touches the page.** Lounge reads no YouTube markup, CSS or selectors and depends on nothing internal
  to the page; what it uses are web standards. _Transport:_ the preload serializes one self-contained function
  into the page's main world (`webFrame.executeJavaScript`) before the page's own scripts run, wrapping
  `navigator.mediaSession.setActionHandler` so play/pause/next/previous call the handlers the page itself
  registered — every call is still forwarded to the real API, so the page keeps its own media-key behaviour,
  and the request/answer round trip is one `data-` attribute plus one custom event on `documentElement`
  carrying plain JSON. _Playback:_ from the isolated world the video hook finds the page's `<video>` element
  (`document.querySelector("video")`) and listens to its standard media events (`play`, `pause`, `timeupdate`,
  `volumechange`, `durationchange`, `seeked`), writing back only the element's standard `volume`, `currentTime`,
  `playbackRate` and `requestPictureInPicture()`. _Keys:_ the optional `vim-mode` layer runs its own engine in
  the page and draws its own HUD and hint markers, reading focus and scroll position and rewriting nothing.
  `MediaSession` and `HTMLMediaElement` are standards, not YouTube APIs, and no mechanism here depends on a
  `ytmusic-*` selector, so a YouTube redesign cannot turn any of them into scraping. _Update toast:_ the one element
  Lounge adds to the page — a card in a shadow root at the bottom-right, holding no reference to anything the
  page owns and reading none of its markup (see [DECISIONS.md entry 14](docs/DECISIONS.md)). In the other direction the
  only privileged channel stays narrow: the preload's typed, channel-whitelisted message surface.
- YouTube data is read with CDP network interception, in-process and local-only. Nothing observed is forwarded,
  replayed or uploaded.
- **Two documents, not one.** The music window shows the music page, and — because YouTube Music's _Sign in_
  button is an ordinary link out of the app — Google's own sign-in pages (`accounts.google.com`,
  `accounts.youtube.com`, the consent interstitials, and `www.youtube.com/signin` on that path only). A navigation
  is allowed between those two and nowhere else, a sign-in popup is taken over by the music window instead of
  opened as an extra window, and an abandoned sign-in has a way back (_View → Back to YouTube Music_). See
  [DECISIONS.md entry 15](docs/DECISIONS.md).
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
