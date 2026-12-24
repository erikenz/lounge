# Lounge

Lounge is an Electron desktop app for [YouTube Music](https://music.youtube.com). It runs the web player in a desktop window, tracks playback state from the page's own network traffic, and extends the app through a built-in plugin runtime.

## Features

- **Desktop shell:** keyboard shortcuts, native menu and right-click context menu, in-page settings dialog, window geometry and volume persistence, and a debug state overlay.
- **Wire-level playback state:** an in-process Chrome DevTools Protocol interceptor reads YouTube Music's InnerTube traffic instead of scraping the page's DOM.
- **Plugin runtime:** first-party plugins can contribute settings, panel commands, overlays, global shortcuts, notifications and page integrations.
- **Desktop integration:** Linux MPRIS media controls, global media keys, desktop notifications and picture-in-picture.
- **Packaged updates:** AppImage builds check GitHub Releases and can download and install updates in the background.

## Install

Prebuilt packages are published on [GitHub Releases](https://github.com/erikenz/lounge/releases) for Linux (`x86_64` / `amd64`).

### AppImage

```sh
chmod +x lounge-music-x86_64.AppImage
./lounge-music-x86_64.AppImage
```

The AppImage checks for updates on startup and installs a verified update when you quit, or immediately when you choose **Restart to update** from the toast or menu. Update checks can be disabled in Settings.

### Debian / Ubuntu

```sh
sudo apt install ./lounge-music-<version>-amd64.deb
```

### Arch Linux

```sh
sudo pacman -U ./lounge-music-<version>-x64.pacman
```

The deb and pacman packages update through the system package manager.

### Verify release downloads

When a release is signed, its artifacts and `SHA256SUMS` include detached GPG signatures (`.sig`). The Lounge Releases key fingerprint is `D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68`.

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

Plugins are enabled and configured from the settings dialog (`Ctrl+,`, or `Cmd+,` on macOS). Running plugins that own a panel can also be opened from the page's right-click menu. Two plugins (`synced-lyrics` and `vim-mode`) inject into the YouTube Music page and declare `capabilities: { dom: true }`; enabling either shows a warning and asks for confirmation.

The menu bar is shown by default; **Settings → App** can auto-hide it until `Alt` is pressed.

## Data and network

Lounge has no user accounts, backend service, analytics or telemetry. Settings, plugin configuration and plugin storage live under Electron's user data directory; deleting that directory resets the app and signs you out of YouTube Music.

The app observes YouTube Music's network traffic locally and does not forward it. The `synced-lyrics` plugin, once enabled, sends the current track's artist, title and duration to `lrclib.net` to look up lyrics; if translation is enabled, it sends lyric text to `translate.googleapis.com`. AppImage builds also query GitHub Releases for updates unless disabled in Settings.

## Development

Requires **Node >= 22** (CI uses Node 22) and **pnpm 12.28** (pinned via `packageManager` in `package.json`). The app scripts assume a POSIX shell (Linux or macOS): they strip `ELECTRON_RUN_AS_NODE` (exported by some agent terminals, which makes the Electron binary run as plain Node) and default the debugging port with `${VAR:-default}`.

```sh
pnpm install
pnpm turbo lint typecheck test build   # the gate CI runs
pnpm dev:music                         # run in development (watch)
pnpm debug:music                       # dev server with remote debugging (CDP on 9222)
pnpm start:music                       # run the built app
pnpm smoke                             # build, then verify the real app headlessly
pnpm -F lounge-music dist              # build AppImage, deb and pacman into apps/music/release/
pnpm -F lounge-music dist:dir          # unpacked directory, for smoke-testing
```

If the app exits immediately because your shell exports `ELECTRON_RUN_AS_NODE`, the `dev` and `start` scripts unset it. For a packaged AppImage, launch it with:

```sh
env -u ELECTRON_RUN_AS_NODE ./lounge-music-x86_64.AppImage
```

## License

[MIT](LICENSE).
