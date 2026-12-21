# Lounge

A privacy-first Electron shell for [YouTube Music](https://music.youtube.com) on Linux. Lounge adds precise volume control, global media keys, per-channel defaults, synced lyrics and more without rewriting the page, without a server, and without telemetry.

## Features

- **No accounts, no backend, no analytics.** Everything Lounge stores lives on your machine and is yours to delete.
- **The page stays the page.** YouTube Music loads as it does in a browser. Lounge reads the page's own InnerTube traffic in-process over CDP rather than scraping YouTube's markup, CSS or selectors.
- **Reactive now-playing state.** A responsibility-ordered resolver turns network traffic and playback events into one authoritative state for plugins and windows.
- **First-party plugins.** The plugins below ship with the app, are reviewed like app code, and run in the main process.

## Install

Prebuilt Linux packages are published on [GitHub Releases](https://github.com/erikenz/lounge/releases) for `x86_64` / `amd64`.

### AppImage

```sh
chmod +x lounge-music-x86_64.AppImage
./lounge-music-x86_64.AppImage
```

The AppImage updates itself in place. Nothing restarts until you choose **Restart to update**. The check can be turned off in settings.

### Debian / Ubuntu

```sh
sudo apt install ./lounge-music-<version>-amd64.deb
```

### Arch Linux

```sh
sudo pacman -U ./lounge-music-<version>-x64.pacman
```

The deb and pacman packages update through the system package manager.

### Verifying release downloads

Release artifacts and `SHA256SUMS` carry detached GPG signatures (`.sig`) when the release signing key is configured. The Lounge Releases key fingerprint is `D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68`. To verify a download:

```sh
gpg --keyserver hkps://keyserver.ubuntu.com \
  --recv-keys D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68
gpg --verify SHA256SUMS.sig
sha256sum -c SHA256SUMS
```

## Plugins

Twelve first-party plugins ship with Lounge:

| Plugin               | What it does                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| `precise-volume`     | Fine-grained volume slider with a numeric readout, remembering the last level.                        |
| `skip-clipboard`     | Copies `title — author` of the current track and keeps a small local skip list.                       |
| `channel-defaults`   | Remembers a volume per channel and applies it when that channel comes up.                             |
| `volume-step`        | Nudges the volume by a fixed step and shows the current level.                                        |
| `shortcuts`          | Global media keys for play/pause, next and previous.                                                  |
| `adblocker`          | Blocks a short, conservative list of ad and tracker request patterns — never media playback.          |
| `picture-in-picture` | A panel button that puts the playing video into picture-in-picture.                                   |
| `playback-speed`     | Five speed presets plus a default rate applied on every track start.                                  |
| `synced-lyrics`      | Lyrics that follow playback with the current line highlighted, in an in-page layer or its own window. |
| `vim-mode`           | Vim-style keyboard navigation — scroll, jump, hint-focus links and inputs — in the page.              |
| `notifications`      | One desktop notification whenever a new track starts.                                                 |
| `sleep-timer`        | A countdown that pauses playback when it reaches zero.                                                |

Plugin configuration lives in the settings window (`Ctrl+,` or `Cmd+,`) under `plugins.<id>`. Two plugins (`synced-lyrics`, `vim-mode`) inject into the YouTube Music page and declare `capabilities: { dom: true }`; enabling a DOM-injecting plugin shows a warning and asks for confirmation each time.

**Optional network features:** `synced-lyrics` sends the current track's artist, title and duration to `lrclib.net` to look up lyrics. If translation is enabled, it sends lyrics text to Google's public translation endpoint. Both are opt-in and off unless configured. All other Lounge data stays local.

## Development

Requires **Node >= 22** (CI pins Node 22) and **pnpm 12.28** (pinned via `packageManager` in `package.json`).

```sh
pnpm install
pnpm turbo lint typecheck test build   # the gate CI runs
pnpm -F lounge-music start             # run the built app
pnpm -F lounge-music dev               # run in development
pnpm -F lounge-music dist              # build AppImage, deb and pacman into apps/music/release/
pnpm -F lounge-music dist:dir          # unpacked directory, for smoke-testing
```

If the app exits instantly with no window, your shell may export `ELECTRON_RUN_AS_NODE`, which makes Electron run as plain Node. `dev` and `start` unset it; for a packaged AppImage run:

```sh
env -u ELECTRON_RUN_AS_NODE ./lounge-music-x86_64.AppImage
```

## License

[MIT](LICENSE).
