# Lounge

Lounge is a collection of desktop apps for YouTube, built as Electron shells
around YouTube's web players. Both apps share the same plugin runtime, settings
dialog, desktop integration and UI library.

- **Lounge Music** — a desktop app for [YouTube Music](https://music.youtube.com).
- **Lounge Watch** — a desktop app for [YouTube](https://www.youtube.com),
  including the watch page, Watch Later and SponsorBlock.

Plugins are off by default in both apps so you can opt into only the features
you want. Lounge Watch is available in English and Spanish.

## Lounge Music

Lounge Music runs YouTube Music in a dedicated desktop window with MPRIS media
controls on Linux, playback state read from the page's own network traffic
rather than screen scraping, and a plugin system for extending the player.

Highlights:

- **Desktop window** with its own menu bar, right-click context menu, window
  geometry and volume memory.
- **Cross-platform desktop packages** for Linux (AppImage, deb, pacman), macOS
  (universal dmg and zip) and Windows (NSIS installer).
- **Linux integration** through MPRIS media controls, desktop media keys and
  notifications.
- **Browser-free playback state** using an in-process Chrome DevTools Protocol
  interceptor for YouTube Music's network traffic.
- **In-page settings** (`Ctrl+,`, or `Cmd+,` on macOS).
- **User-driven verified updates**: a startup check notifies you with a toast
  when a newer release exists; **Download & install** downloads it, verifies the
  signed manifest, installs it and restarts. Settings shows the installed
  version, a manual check button and a Releases link.
- **Plugin runtime** with sixteen first-party plugins, listed below.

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

Packaged Lounge Music builds are published for Linux, macOS and Windows. Sign
in to YouTube Music or YouTube through each app's own window; cookies stay in
the app's profile.

### Linux install script

On Linux, `install.sh` downloads a release artifact for either app, verifies
its SHA-256 against the release's `SHA256SUMS`, and installs it:

```sh
curl -fsSL https://raw.githubusercontent.com/erikenz/lounge/main/install.sh -o install.sh
sh install.sh music          # AppImage to ~/.local/bin/lounge-music
sh install.sh watch --system # .deb via apt-get, or .pacman via pacman
```

The script is POSIX `sh`, so it can also be piped directly
(`curl -fsSL <url> | sh -s -- music`); downloading it first lets you read what
runs. For a reviewed release, use that tag's URL instead of `main`
(`https://raw.githubusercontent.com/erikenz/lounge/v1.2.3/install.sh`).

- **AppImage (default)** installs to `~/.local/bin` (or `--dir <path>`), writes
  a launcher entry under `~/.local/share/applications`, and adds the icon when
  it can be downloaded. It needs no root.
- **`--system`** installs the distribution package instead: `.deb` through
  `apt-get` on Debian/Ubuntu or `.pacman` through `pacman` on Arch. Use
  `--format appimage|deb|pacman` to force a format.
- `--version 1.2.3` installs that release instead of the latest, `--dry-run`
  prints the download and install plan without fetching artifacts, and `-y`
  skips the confirmation prompt (required when no terminal is available).

The script always checks the artifact against `SHA256SUMS`. It does not verify
the detached GPG signature over `SHA256SUMS`; use the manual verification steps
below when you need that guarantee.

### Prebuilt packages

**Lounge Music** and **Lounge Watch** packages are published on the
[GitHub Releases](https://github.com/erikenz/lounge/releases) page:

- **Linux AppImage** — download `lounge-music-x86_64.AppImage`, then:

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

- **macOS** — download `lounge-music-universal.dmg`, open it and drag
  **Lounge Music** into Applications. Builds are currently unsigned and
  unnotarized, so on recent macOS approve the app in **System Settings →
  Privacy & Security** on first launch.

- **Windows** — run `lounge-music-<version>-x64-setup.exe` and follow the
  installer. Builds are currently unsigned, so Windows SmartScreen may ask you
  to confirm before running the installer.

Packaged Lounge Music builds installed outside a system package manager
(AppImage on Linux, signed macOS builds, Windows installer) check GitHub
Releases on startup unless update checks are disabled in **Settings → App**.
Nothing downloads or installs on its own: when a newer version is found, a
toast offers **Download & install**, which downloads it, verifies the signed
release manifest, installs it and restarts the app. The settings card always
shows the installed version, a **Check for updates** button for trying again
after an offline start or failed check, and a link to the Releases page for
changelogs. Linux deb and pacman packages are updated by your system package
manager, not by the in-app updater.

Unsigned macOS builds cannot update in place or deliver macOS notifications
(both need a code signature), so update those installs through Homebrew or the
Releases page and expect notification toasts to be unavailable.

**Lounge Watch** packages are published on the same Releases page for Linux
(AppImage, deb and pacman), macOS (universal dmg and zip) and Windows (NSIS
installer).

### Homebrew (macOS)

The repository also serves as a Homebrew tap:

```sh
brew tap erikenz/lounge https://github.com/erikenz/lounge
brew install --cask erikenz/lounge/lounge-music
brew install --cask erikenz/lounge/lounge-watch
```

The casks download the latest release's universal dmg. Upgrade them with
`brew upgrade --cask erikenz/lounge/lounge-music` (or `brew upgrade --cask`
for both). Because macOS builds are unsigned and unnotarized, approve the app
in **System Settings → Privacy & Security** on first launch.

If an AppImage does not launch because FUSE is unavailable on your system, run
it with:

```sh
./lounge-music-x86_64.AppImage --appimage-extract-and-run
```

### Verify release downloads

Update manifests (`latest.yml`, `latest-mac.yml`, `latest-linux*.yml`) carry
Ed25519 signatures verified by the app against the public key pinned in
`apps/music/package.json`. When GPG signing is configured, artifacts and
`SHA256SUMS` also include detached GPG signatures (`.sig`). The Lounge Releases
key fingerprint is:

`D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68`

```sh
gpg --keyserver hkps://keyserver.ubuntu.com \
  --recv-keys D5FA7D7A654F6BB819EE554AD8EE78F3C390FB68
gpg --verify SHA256SUMS.sig
sha256sum -c SHA256SUMS
```

## Plugins

Plugins are disabled on first launch. Open Settings with `Ctrl+,` (`Cmd+,` on
macOS) to enable and configure them. Plugins that inject into the web page show
an injection warning and ask for confirmation before they are enabled. Player
plugins act on the page by default; a plugin's panel is an optional pop-out or
fallback that can be opened from Settings.

On macOS, the `shortcuts` plugin's media keys need Accessibility permission
(**System Settings → Privacy & Security → Accessibility**); macOS notifications
also need a code-signed app, so they are unavailable in the current unsigned
builds.

### Lounge Music plugins

| Plugin               | What it does                                                                                                                                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `precise-volume`     | Snaps YouTube Music's volume control to a fine step with a numeric readout (and a fallback panel/control), remembering the last level.                                                                                       |
| `channel-defaults`   | Remembers a volume per channel and applies it when that channel comes up.                                                                                                                                                    |
| `shortcuts`          | Global media keys for play/pause, next and previous (shared with Lounge Watch).                                                                                                                                              |
| `adblocker`          | Blocks a short, conservative list of ad and tracker request patterns — never media playback.                                                                                                                                 |
| `picture-in-picture` | An in-page player button (or fallback panel) that puts the playing video into picture-in-picture.                                                                                                                            |
| `playback-speed`     | Five speed presets plus a default rate applied on every track start.                                                                                                                                                         |
| `synced-lyrics`      | Lyrics that follow playback with the current line highlighted, in an in-page layer or its own window; translation through Google Translate, DeepL or LibreTranslate, including per-line translation of mixed-language songs. |
| `vim-mode`           | Vim-style keyboard navigation — scroll, jump, hint-focus links and inputs — in the page.                                                                                                                                     |
| `notifications`      | One desktop notification whenever a new track starts.                                                                                                                                                                        |
| `sleep-timer`        | An in-page timer control (or fallback panel) that pauses playback when it reaches zero.                                                                                                                                      |
| `duplicate-finder`   | Adds "Find duplicates" to the playlist header's action menu to find exact and variant duplicate songs and pick which to remove.                                                                                              |
| `country-charts`     | Adds a country selector next to the More button of Explore's Top songs and Trending shelves, showing another country's charts without changing the account location.                                                         |
| `stats-for-nerds`    | An in-page stats overlay with YouTube views/plays, genre and subgenres from iTunes/MusicBrainz/Wikipedia/optional Discogs, optional Last.fm global stats, and live technical stats.                                          |
| `video-toggle`       | Prefers the song/cover view by default, keeps YouTube Music's Song/Video switcher available, and forces song mode for audio-only tracks.                                                                                     |
| `disliked-filter`    | Keeps a local blocklist of disliked tracks, auto-skips them and hides matching rows; managed from an optional panel.                                                                                                         |
| `together`           | Listens to music together in a private peer-to-peer room: shared playback, queue and playlist import, collaboration modes, play-now/add-to-queue prompts and automatic host handoff.                                         |

### Lounge Watch plugins

| Plugin             | What it does                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watch-later`      | Mirrors YouTube's Watch Later list into local SQLite, syncs changes back, and enhances the Watch Later page with search, filters and progress.                                     |
| `sponsorblock`     | Skips sponsor segments using either the official SponsorBlock extension (downloaded after consent) or the built-in SponsorBlock API client.                                        |
| `disable-autoplay` | Stops YouTube from automatically playing the next video.                                                                                                                           |
| `gestures`         | Mouse gestures on the YouTube player.                                                                                                                                              |
| `dim-viewed`       | Dims cards that YouTube marks as already watched.                                                                                                                                  |
| `debloat`          | Hides parts of YouTube's layout such as the Shorts shelf.                                                                                                                          |
| `shortcuts`        | Global media keys for play/pause, next and previous (shared with Lounge Music).                                                                                                    |
| `together`         | Watches videos together in a private peer-to-peer room: shared playback, queue and playlist import, collaboration modes, play-now/add-to-queue prompts and automatic host handoff. |

The menu bar is shown by default; **Settings → App** can auto-hide it until
`Alt` is pressed.

## Data, privacy and network

Lounge has no user accounts, backend service, analytics or telemetry. App
settings, plugin configuration and plugin storage live in the Electron user
data directory — typically `~/.config/lounge-music` on Linux,
`~/Library/Application Support/lounge-music` on macOS and
`%APPDATA%\lounge-music` on Windows (same for `lounge-watch`). Deleting that
directory resets the app and signs you out of YouTube.

Lounge Music observes YouTube Music's network traffic locally and does not
forward it. When enabled:

- `synced-lyrics` sends the current track's artist, title and duration to
  `lrclib.net` to look up lyrics; if translation is enabled, it sends lyric text
  to the selected translation provider: Google Translate
  (`translate.googleapis.com`), DeepL (`api.deepl.com` or
  `api-free.deepl.com`), or the LibreTranslate instance URL you configure.
  API keys for DeepL or LibreTranslate are stored in the plugin config file.
  With mixed-language translation enabled, each line is gated separately:
  Google sends each line as its own repeated `q` field to `translate_a/t` and
  reports a detected source language per line, while DeepL and LibreTranslate
  return per-line source languages in their batch responses. A single line that
  mixes two languages still gets one detected language and one whole-line
  translation.
- `stats-for-nerds` reads track view counts from YouTube's player endpoint and
  looks up the track's genre from Apple's keyless iTunes Search API
  (`itunes.apple.com`). It queries the keyless MusicBrainz API
  (`musicbrainz.org`, paced around one request per second, with a User-Agent)
  for recording genres and tags as subgenres, and the English Wikipedia API
  (`en.wikipedia.org`) as a keyless fallback for infobox genres. When a Discogs
  token is configured in the plugin settings, it also queries `api.discogs.com`
  for release styles as subgenres; without a token no Discogs request is made.
  When a Last.fm API key is configured, it sends the current artist and title
  to `ws.audioscrobbler.com` for Last.fm listener counts, scrobble counts and
  tags; those rows are hidden when no key is configured. (Last.fm requires a Pro
  subscription for new API keys and non-scrobbling methods.) Tokens and API
  keys are stored in the plugin config file.
- `duplicate-finder` reads playlist entries and applies removals through
  YouTube Music's InnerTube API using your signed-in session cookies.
- `country-charts` reads country chart data from YouTube Music's InnerTube
  charts endpoint using your signed-in session cookies; selecting a country
  only filters that request and does not change your account location.
- `adblocker` filters matching requests locally.
- `together` connects room peers directly over WebRTC data channels. Signaling
  goes through Trystero's default public Nostr relays (hashed room topics and
  encrypted handshakes) and public STUN servers; room state, queue and playback
  details never pass through a Lounge-operated server. Users can optionally
  configure their own Nostr relay or TURN server in the plugin settings. A room code is the shared secret and should
  only be given to people you want in the room.

Packaged Lounge Music builds installed outside a system package manager query
GitHub Releases for updates unless update checks are disabled in Settings.
Packaged Lounge Watch builds use the same update flow and setting. Unsigned
macOS builds skip in-app updates because Squirrel.Mac requires a signed app;
update those through Homebrew or the Releases page.

Lounge Watch observes YouTube page traffic locally. When enabled:

- `watch-later` stores the mirrored list in a local SQLite database under the
  app's user data directory and uses your signed-in YouTube session cookies to
  read and update your watch-later list.
- `sponsorblock` either downloads the pinned official SponsorBlock extension
  from its release host after you consent, or queries the SponsorBlock API
  directly depending on the mode you choose.

## Build from source

Requires **Node.js >= 22.12** and **pnpm 12.30** (pinned in `package.json`).
On Windows, also install the **Microsoft Visual C++ Redistributable (x64)**: the
native `turbo` binary and Electron's install helper fail without the MSVC
runtime on a clean Windows install.

```sh
git clone https://github.com/erikenz/lounge.git
cd lounge
corepack enable
pnpm install
```

Build packages for the current platform into the app's `release/` directory:

```sh
pnpm -F lounge-music dist        # current platform
pnpm -F lounge-music dist:linux  # Linux: AppImage, deb and pacman
pnpm -F lounge-music dist:mac    # macOS: universal dmg and zip
pnpm -F lounge-music dist:win    # Windows: NSIS installer
pnpm -F lounge-watch dist        # current platform
pnpm -F lounge-watch dist:linux  # Linux: AppImage, deb and pacman
pnpm -F lounge-watch dist:mac    # macOS: universal dmg and zip
pnpm -F lounge-watch dist:win    # Windows: NSIS installer
```

Or run either app in development mode, which picks up source changes:

```sh
pnpm dev:music
pnpm dev:watch
```

To run the built app without packaging, use `pnpm start:music` or
`pnpm start:watch`. Build an unpacked directory for smoke testing with
`pnpm -F lounge-music dist:dir` or `pnpm -F lounge-watch dist:dir`.

Packaging skips electron-builder's native module rebuild
(`nativeModules.npmRebuild: false` in both app manifests): the repo patch for
`dbus-next` replaces its optional `usocket` native addon with Node's built-in
sockets, and Lounge Watch's `node:sqlite` is built into Electron's Node runtime.
This keeps cross-platform packages free of a host-built binary and avoids
compiling a POSIX-only addon on Windows.

### Development checks

```sh
pnpm turbo lint typecheck test build   # full CI gate
pnpm smoke                             # smoke-test the built Music app
pnpm smoke:watch                       # smoke-test the built Watch app
```

Additional agent and testing notes live in [`docs/agents/`](docs/agents/).

## Theming

Both apps follow an optional `theme.json` in their user-data directory
(`~/.config/lounge-music/theme.json`, `~/.config/lounge-watch/theme.json` on
Linux). Settings → Appearance toggles custom theming and chooses
System/Dark/Light. The file accepts raw Lounge `colors` or a portable
terminal-style `palette` (see
[`packages/ui/src/theme.ts`](packages/ui/src/theme.ts)); changes apply live.

Omarchy users can install the shipped template and theme-set hook:

```sh
./contrib/omarchy/setup.sh
```

See [`contrib/omarchy/README.md`](contrib/omarchy/README.md) for details.

## License

[MIT](LICENSE).
