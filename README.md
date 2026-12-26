# Lounge

Lounge is a collection of desktop apps for YouTube, built as Electron shells
around YouTube's web players. Both apps share the same plugin runtime, settings
dialog, Linux desktop integration and UI library.

- **Lounge Music** — a desktop app for [YouTube Music](https://music.youtube.com).
- **Lounge Watch** — a desktop app for [YouTube](https://www.youtube.com),
  including the watch page, Watch Later and SponsorBlock.

Plugins are off by default in both apps so you can opt into only the features
you want. Lounge Watch is available in English and Spanish.

## Lounge Music

Lounge Music runs YouTube Music in a dedicated desktop window with native Linux
media controls, playback state read from the page's own network traffic rather
than screen scraping, and a plugin system for extending the player.

Highlights:

- **Desktop window** with its own menu bar, right-click context menu, window
  geometry and volume memory.
- **Linux integration** through MPRIS media controls, desktop media keys and
  notifications.
- **Browser-free playback state** using an in-process Chrome DevTools Protocol
  interceptor for YouTube Music's network traffic.
- **In-page settings** (`Ctrl+,`, or `Cmd+,` on macOS).
- **Verified updates** in AppImage builds: check GitHub Releases and install an
  update when you quit, or immediately via **Restart to update**.
- **Plugin runtime** with twelve first-party plugins, listed below.

## Lounge Watch

Lounge Watch puts `www.youtube.com` in a desktop window with the same shell
foundation as Lounge Music: media keys, transport controls, volume handling,
MPRIS integration, an in-page settings dialog and plugin support.

Highlights:

- **Watch page support** with player transport, volume and media-session
  integration.
- **English and Spanish interface** for the app, menus, settings and plugins.
- **Watch Later mirror** in a local SQLite database, with search, filters,
  row progress, saved-card dimming, a thumbnail save button and the `w`
  shortcut.
- **SponsorBlock** support through either the official extension (downloaded
  at runtime after you explicitly consent) or a built-in API client.
- **YouTube cleanup and player shortcuts**, including hiding Shorts and other
  clutter, disabling autoplay, dimming watched cards and mouse gestures on the
  player.

## Install

Linux packages are built for `x86_64` / `amd64`. Sign in to YouTube Music or
YouTube through each app's own window; cookies stay in the app's profile.

### Prebuilt packages

**Lounge Music** packages are published on the
[GitHub Releases](https://github.com/erikenz/lounge/releases) page:

- **AppImage** — download `lounge-music-x86_64.AppImage`, then:

  ```sh
  chmod +x lounge-music-x86_64.AppImage
  ./lounge-music-x86_64.AppImage
  ```

- **Debian / Ubuntu** — install the `.deb` package with:

  ```sh
  sudo apt install ./lounge-music-<version>-amd64.deb
  ```

- **Arch Linux** — install the pacman package with:

  ```sh
  sudo pacman -U lounge-music-<version>-x64.pacman
  ```

The deb and pacman packages update through your system package manager. The
AppImage checks GitHub Releases for updates on startup; update checks can be
disabled in Settings.

Lounge Watch currently builds from source as a Linux AppImage, deb or pacman
package. See
[Build from source](#build-from-source) below; when a published release is
available it will appear on the same Releases page.

If an AppImage does not launch because FUSE is unavailable on your system, run
it with:

```sh
./lounge-music-x86_64.AppImage --appimage-extract-and-run
```

### Verify release downloads

When a release is signed, its artifacts and `SHA256SUMS` include detached GPG
signatures (`.sig`). The Lounge Releases key fingerprint is:

`D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68`

```sh
gpg --keyserver hkps://keyserver.ubuntu.com \
  --recv-keys D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68
gpg --verify SHA256SUMS.sig
sha256sum -c SHA256SUMS
```

## Plugins

Plugins are disabled on first launch. Open Settings with `Ctrl+,` (`Cmd+,` on
macOS) to enable and configure them. Plugins that inject into the web page ask
for confirmation before they are enabled, and plugins with their own panel can
also be opened from the page's right-click menu.

### Lounge Music plugins

| Plugin               | What it does                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| `precise-volume`     | Fine-grained volume slider with a numeric readout, remembering the last level.                        |
| `skip-clipboard`     | Copies `title — author` of the current track and keeps a small local skip list.                       |
| `channel-defaults`   | Remembers a volume per channel and applies it when that channel comes up.                             |
| `volume-step`        | Nudges the volume by a fixed step and shows the current level.                                        |
| `shortcuts`          | Global media keys for play/pause, next and previous (shared with Lounge Watch).                       |
| `adblocker`          | Blocks a short, conservative list of ad and tracker request patterns — never media playback.          |
| `picture-in-picture` | A panel button that puts the playing video into picture-in-picture.                                   |
| `playback-speed`     | Five speed presets plus a default rate applied on every track start.                                  |
| `synced-lyrics`      | Lyrics that follow playback with the current line highlighted, in an in-page layer or its own window. |
| `vim-mode`           | Vim-style keyboard navigation — scroll, jump, hint-focus links and inputs — in the page.              |
| `notifications`      | One desktop notification whenever a new track starts.                                                 |
| `sleep-timer`        | A countdown that pauses playback when it reaches zero.                                                |

### Lounge Watch plugins

| Plugin             | What it does                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `watch-later`      | Mirrors YouTube's Watch Later list into local SQLite, syncs changes back, and enhances the Watch Later page with search, filters and progress. |
| `sponsorblock`     | Skips sponsor segments using either the official SponsorBlock extension (downloaded after consent) or the built-in SponsorBlock API client.    |
| `disable-autoplay` | Stops YouTube from automatically playing the next video.                                                                                       |
| `gestures`         | Mouse gestures on the YouTube player.                                                                                                          |
| `dim-viewed`       | Dims cards that YouTube marks as already watched.                                                                                              |
| `debloat`          | Hides parts of YouTube's layout such as the Shorts shelf.                                                                                      |
| `shortcuts`        | Global media keys for play/pause, next and previous (shared with Lounge Music).                                                                |

The menu bar is shown by default; **Settings → App** can auto-hide it until
`Alt` is pressed.

## Data, privacy and network

Lounge has no user accounts, backend service, analytics or telemetry. App
settings, plugin configuration and plugin storage live in the Electron user
data directory — typically `~/.config/lounge-music` and `~/.config/lounge-watch`
on Linux. Deleting that directory resets the app and signs you out of YouTube.

Lounge Music observes YouTube Music's network traffic locally and does not
forward it. When enabled:

- `synced-lyrics` sends the current track's artist, title and duration to
  `lrclib.net` to look up lyrics; if translation is enabled, it sends lyric text
  to `translate.googleapis.com`.
- `adblocker` filters matching requests locally.

Music AppImage builds query GitHub Releases for updates unless update checks are
disabled in Settings. Lounge Watch does not yet have an automatic update feed.

Lounge Watch observes YouTube page traffic locally. When enabled:

- `watch-later` stores the mirrored list in a local SQLite database under the
  app's user data directory and uses your signed-in YouTube session cookies to
  read and update your watch-later list.
- `sponsorblock` either downloads the pinned official SponsorBlock extension
  from its release host after you consent, or queries the SponsorBlock API
  directly depending on the mode you choose.

## Build from source

Requires **Node.js >= 22** and **pnpm 12.30** (pinned in `package.json`).

```sh
git clone https://github.com/erikenz/lounge.git
cd lounge
corepack enable
pnpm install
```

Build Linux packages into the app's `release/` directory:

```sh
pnpm -F lounge-music dist     # AppImage, deb and pacman
pnpm -F lounge-watch dist     # AppImage, deb and pacman
```

Or run either app in development mode, which picks up source changes:

```sh
pnpm dev:music
pnpm dev:watch
```

To run the built app without packaging, use `pnpm start:music` or
`pnpm start:watch`. Build an unpacked directory for smoke testing with
`pnpm -F lounge-music dist:dir` or `pnpm -F lounge-watch dist:dir`.

### Development checks

```sh
pnpm turbo lint typecheck test build   # full CI gate
pnpm smoke                             # smoke-test the built Music app
pnpm smoke:watch                       # smoke-test the built Watch app
```

Additional agent and testing notes live in [`docs/agents/`](docs/agents/).

## License

[MIT](LICENSE).
