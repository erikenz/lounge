#!/bin/sh
# Lounge installer for Linux.
#
# Downloads a release artifact from GitHub Releases, verifies it against the
# release's SHA256SUMS, and installs it. POSIX sh so this works on any Linux
# distribution's /bin/sh:
#
#   curl -fsSL https://raw.githubusercontent.com/erikenz/lounge/main/install.sh \
#     | sh -s -- music
#
# Run `sh install.sh --help` for options.

set -eu

REPO="erikenz/lounge"
API_ROOT="https://api.github.com/repos/$REPO/releases"
RAW_ROOT="https://raw.githubusercontent.com/$REPO"
DEFAULT_INSTALL_DIR="$HOME/.local/bin"

APP=""
SYSTEM=0
FORMAT=""
VERSION=""
INSTALL_DIR=""
ASSUME_YES=0
DRY_RUN=0
TMP_DIR=""

cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup 0
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM
trap 'cleanup; exit 129' HUP

say() {
  printf '%s\n' "$*"
}

warn() {
  printf 'install.sh: warning: %s\n' "$*" >&2
}

die() {
  printf 'install.sh: error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage: sh install.sh <music|watch> [options]

Install a Lounge app on Linux from GitHub Releases. The artifact is downloaded,
its SHA-256 is verified against the release SHA256SUMS, and then it is
installed.

AppImage is the default: it installs to ~/.local/bin without root and writes a
desktop entry. --system installs the distribution package instead (a .deb via
apt-get, or a .pacman via pacman).

Options:
  --system             Install via the system package manager instead of the AppImage.
  --format <format>    Force a package format: appimage, deb or pacman.
  --version <version>  Install a specific release (for example 1.2.3 or v1.2.3).
  --dir <path>         AppImage install directory (default: ~/.local/bin).
  -y, --yes            Do not ask for confirmation.
  --dry-run            Resolve and print what would happen without downloading.
  -h, --help           Show this help.

Examples:
  sh install.sh music
  sh install.sh watch --system
  sh install.sh music --format appimage --version 1.2.3 --dir "$HOME/Applications"
EOF
}

usage_die() {
  printf 'install.sh: %s\n\n' "$*" >&2
  usage >&2
  exit 2
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    music | watch)
      if [ -n "$APP" ]; then
        usage_die "app already given: $APP"
      fi
      APP=$1
      shift
      ;;
    --system)
      SYSTEM=1
      shift
      ;;
    --format)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        usage_die "--format needs a value"
      fi
      FORMAT=$2
      shift 2
      ;;
    --format=*)
      FORMAT=${1#*=}
      if [ -z "$FORMAT" ]; then
        usage_die "--format needs a value"
      fi
      shift
      ;;
    --version)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        usage_die "--version needs a value"
      fi
      VERSION=$2
      shift 2
      ;;
    --version=*)
      VERSION=${1#*=}
      if [ -z "$VERSION" ]; then
        usage_die "--version needs a value"
      fi
      shift
      ;;
    --dir)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        usage_die "--dir needs a value"
      fi
      INSTALL_DIR=$2
      shift 2
      ;;
    --dir=*)
      INSTALL_DIR=${1#*=}
      if [ -z "$INSTALL_DIR" ]; then
        usage_die "--dir needs a value"
      fi
      shift
      ;;
    -y | --yes)
      ASSUME_YES=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    -*)
      usage_die "unknown option: $1"
      ;;
    *)
      usage_die "unexpected argument: $1"
      ;;
  esac
done

if [ -z "$APP" ]; then
  usage_die "missing app: expected music or watch"
fi

case "$FORMAT" in
  "" | appimage | deb | pacman) ;;
  *) usage_die "unknown format: $FORMAT (expected appimage, deb or pacman)" ;;
esac

if [ "$SYSTEM" -eq 1 ] && [ -n "$FORMAT" ]; then
  usage_die "--system and --format cannot be combined"
fi

if [ -n "$VERSION" ]; then
  case "$VERSION" in
    v*) RELEASE_TAG_INPUT=$VERSION ;;
    *) RELEASE_TAG_INPUT="v$VERSION" ;;
  esac
  VERSION=${RELEASE_TAG_INPUT#v}
  case "$VERSION" in
    "" | *[!0-9A-Za-z._+-]*) usage_die "invalid version: $RELEASE_TAG_INPUT" ;;
  esac
else
  RELEASE_TAG_INPUT=""
fi

if [ -z "$FORMAT" ]; then
  if [ "$SYSTEM" -eq 1 ]; then
    if command -v apt-get >/dev/null 2>&1; then
      FORMAT=deb
    elif command -v pacman >/dev/null 2>&1; then
      FORMAT=pacman
    else
      die "no supported system package manager found (apt-get or pacman); omit --system to install the AppImage"
    fi
  else
    FORMAT=appimage
  fi
fi

if [ "$FORMAT" != "appimage" ] && [ -n "$INSTALL_DIR" ]; then
  usage_die "--dir only applies to AppImage installs"
fi

case "$APP" in
  music)
    APP_ID="lounge-music"
    APP_NAME="Lounge Music"
    APP_COMMENT="YouTube Music desktop app"
    APP_CATEGORIES="Audio;AudioVideo;"
    APP_WMCLASS="com.loungemusic.app"
    APP_SOURCE_DIR="apps/music"
    ;;
  watch)
    APP_ID="lounge-watch"
    APP_NAME="Lounge Watch"
    APP_COMMENT="YouTube desktop app"
    APP_CATEGORIES="AudioVideo;"
    APP_WMCLASS="com.loungewatch.app"
    APP_SOURCE_DIR="apps/watch"
    ;;
esac

OS_NAME=$(uname -s)
if [ "$OS_NAME" = "Darwin" ]; then
  die "install.sh supports Linux only; on macOS use Homebrew: brew install --cask erikenz/lounge/$APP_ID"
fi
if [ "$OS_NAME" != "Linux" ]; then
  die "install.sh supports Linux only (detected $OS_NAME)"
fi

for required_command in curl sha256sum awk mktemp install; do
  if ! command -v "$required_command" >/dev/null 2>&1; then
    die "required command not found: $required_command"
  fi
done

MACHINE_ARCH=$(uname -m)
case "$MACHINE_ARCH" in
  x86_64 | amd64)
    APPIMAGE_ARCHES="x86_64 x64 amd64"
    DEB_ARCHES="amd64 x86_64"
    PACMAN_ARCHES="x64 x86_64 amd64"
    ;;
  aarch64 | arm64)
    APPIMAGE_ARCHES="arm64 aarch64"
    DEB_ARCHES="arm64 aarch64"
    PACMAN_ARCHES="arm64 aarch64"
    ;;
  *)
    die "unsupported architecture: $MACHINE_ARCH"
    ;;
esac

if [ "$FORMAT" = "deb" ]; then
  PKG_MANAGER="apt-get"
  command -v apt-get >/dev/null 2>&1 || die "deb installs need apt-get; use --format appimage instead"
elif [ "$FORMAT" = "pacman" ]; then
  PKG_MANAGER="pacman"
  command -v pacman >/dev/null 2>&1 || die "pacman installs need pacman; use --format appimage instead"
fi

if [ "$FORMAT" != "appimage" ] && [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || die "sudo is required to install the $FORMAT package"
fi

TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/lounge-install.XXXXXX")
RELEASE_JSON="$TMP_DIR/release.json"

if [ -n "$RELEASE_TAG_INPUT" ]; then
  RELEASE_URL="$API_ROOT/tags/$RELEASE_TAG_INPUT"
else
  RELEASE_URL="$API_ROOT/latest"
fi

if ! curl -fsSL --proto '=https' --tlsv1.2 -o "$RELEASE_JSON" "$RELEASE_URL"; then
  die "could not fetch release metadata from $RELEASE_URL (unknown version or network failure)"
fi

RELEASE_TAG=$(grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"' "$RELEASE_JSON" \
  | sed 's/.*"\([^"]*\)"$/\1/' | head -n 1 || true)
if [ -z "$RELEASE_TAG" ]; then
  die "release metadata did not include a tag_name"
fi
RELEASE_VERSION=${RELEASE_TAG#v}

ASSET_URLS=$(grep -o '"browser_download_url"[[:space:]]*:[[:space:]]*"[^"]*"' "$RELEASE_JSON" \
  | sed 's/^[^:]*:[[:space:]]*"//; s/"$//' || true)
if [ -z "$ASSET_URLS" ]; then
  die "release $RELEASE_TAG has no downloadable assets"
fi

# Prints the download URL of the first asset whose filename matches the glob
# pattern passed as $1. Runs in a pipeline subshell, so it only prints the match.
find_asset_url() {
  find_pattern=$1
  printf '%s\n' "$ASSET_URLS" | while IFS= read -r find_url; do
    if [ -z "$find_url" ]; then
      continue
    fi
    find_name=${find_url##*/}
    # shellcheck disable=SC2254 # unquoted on purpose: the variable is a glob
    case "$find_name" in
      $find_pattern)
        printf '%s\n' "$find_url"
        break
        ;;
    esac
  done
}

# Prints the URL of the release asset for a format and the given arch
# candidates. Always exits 0; an empty result means no asset matched.
select_asset_url() {
  select_ext=$1
  shift
  for select_arch in "$@"; do
    for select_pattern in \
      "lounge-$APP-*-$select_arch.$select_ext" \
      "lounge-$APP-$select_arch.$select_ext"; do
      select_match=$(find_asset_url "$select_pattern")
      if [ -n "$select_match" ]; then
        printf '%s\n' "$select_match"
        return 0
      fi
    done
  done
  return 0
}

case "$FORMAT" in
  appimage)
    # shellcheck disable=SC2086 # arch candidates are a deliberate word list
    ASSET_URL=$(select_asset_url AppImage $APPIMAGE_ARCHES)
    ;;
  deb)
    # shellcheck disable=SC2086 # arch candidates are a deliberate word list
    ASSET_URL=$(select_asset_url deb $DEB_ARCHES)
    ;;
  pacman)
    # shellcheck disable=SC2086 # arch candidates are a deliberate word list
    ASSET_URL=$(select_asset_url pacman $PACMAN_ARCHES)
    ;;
esac

if [ -z "$ASSET_URL" ]; then
  die "no $FORMAT asset for $APP_NAME $RELEASE_VERSION on $MACHINE_ARCH in release $RELEASE_TAG"
fi
case "$ASSET_URL" in
  https://*) ;;
  *) die "refusing non-HTTPS asset URL: $ASSET_URL" ;;
esac
ASSET_NAME=${ASSET_URL##*/}

SUM_URL=$(find_asset_url "SHA256SUMS")
if [ -z "$SUM_URL" ]; then
  die "release $RELEASE_TAG does not publish SHA256SUMS; refusing to install unverified"
fi
case "$SUM_URL" in
  https://*) ;;
  *) die "refusing non-HTTPS checksum URL: $SUM_URL" ;;
esac

if [ "$FORMAT" = "appimage" ]; then
  BINDIR=${INSTALL_DIR:-$DEFAULT_INSTALL_DIR}
  # shellcheck disable=SC2088 # matching a literal leading ~/, not asking sh to expand it
  case "$BINDIR" in
    "~") BINDIR=$HOME ;;
    "~/"*) BINDIR="$HOME/${BINDIR#\~/}" ;;
  esac
  if [ "$BINDIR" != "/" ]; then
    BINDIR=${BINDIR%/}
  fi
  BINARY="$BINDIR/$APP_ID"
  DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  DESKTOP_FILE="$DESKTOP_DIR/$APP_ID.desktop"
  ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/512x512/apps"
  ICON_FILE="$ICON_DIR/$APP_ID.png"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  say "Lounge installer (dry run)"
  say "  App:      $APP_NAME $RELEASE_VERSION ($RELEASE_TAG)"
  say "  Format:   $FORMAT"
  say "  Artifact: $ASSET_NAME"
  say "  URL:      $ASSET_URL"
  say "  Checksum: SHA256SUMS"
  if [ "$FORMAT" = "appimage" ]; then
    say "  Install:  $BINARY"
    say "  Desktop:  $DESKTOP_FILE"
  else
    say "  Install:  via $PKG_MANAGER ($ASSET_NAME)"
  fi
  exit 0
fi

if [ "$FORMAT" = "appimage" ]; then
  ACTION="Install $APP_NAME $RELEASE_VERSION (AppImage) to $BINARY"
else
  ACTION="Install $APP_NAME $RELEASE_VERSION via $PKG_MANAGER ($ASSET_NAME)"
fi

if [ "$ASSUME_YES" -ne 1 ]; then
  if [ -r /dev/tty ] && [ -w /dev/tty ]; then
    printf '%s? [y/N] ' "$ACTION" > /dev/tty
    IFS= read -r REPLY < /dev/tty || REPLY=""
    case "$REPLY" in
      y | Y | yes | YES) ;;
      *)
        say "Aborted."
        exit 1
        ;;
    esac
  else
    die "no terminal available for confirmation; re-run with --yes"
  fi
fi

ASSET_PATH="$TMP_DIR/$ASSET_NAME"
SUM_PATH="$TMP_DIR/SHA256SUMS"

say "Downloading $ASSET_NAME ($RELEASE_VERSION)..."
if ! curl -fsSL --proto '=https' --tlsv1.2 -o "$ASSET_PATH" "$ASSET_URL"; then
  die "download failed: $ASSET_URL"
fi

say "Verifying checksum..."
if ! curl -fsSL --proto '=https' --tlsv1.2 -o "$SUM_PATH" "$SUM_URL"; then
  die "could not download SHA256SUMS from $SUM_URL"
fi
EXPECTED_HASH=$(awk -v name="$ASSET_NAME" '
  {
    file = $2
    sub(/^\*/, "", file)
    sub(/^\.\//, "", file)
    if (file == name) {
      print $1
      exit
    }
  }
' "$SUM_PATH")
if [ -z "$EXPECTED_HASH" ]; then
  die "SHA256SUMS has no entry for $ASSET_NAME"
fi
ACTUAL_HASH=$(sha256sum "$ASSET_PATH" | awk '{print $1}')
EXPECTED_HASH=$(printf '%s' "$EXPECTED_HASH" | tr 'A-F' 'a-f')
ACTUAL_HASH=$(printf '%s' "$ACTUAL_HASH" | tr 'A-F' 'a-f')
if [ "$ACTUAL_HASH" != "$EXPECTED_HASH" ]; then
  die "checksum mismatch for $ASSET_NAME: expected $EXPECTED_HASH, got $ACTUAL_HASH"
fi
say "Checksum OK."

if [ "$FORMAT" = "appimage" ]; then
  mkdir -p "$BINDIR" || die "could not create $BINDIR"
  if ! install -m 755 "$ASSET_PATH" "$BINARY"; then
    die "could not install to $BINARY (is $BINDIR writable?)"
  fi

  mkdir -p "$DESKTOP_DIR" || die "could not create $DESKTOP_DIR"
  DESKTOP_EXEC=$BINARY
  case "$DESKTOP_EXEC" in
    *[[:space:]]*) DESKTOP_EXEC="\"$DESKTOP_EXEC\"" ;;
  esac
  cat >"$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=$APP_NAME
Comment=$APP_COMMENT
Exec=$DESKTOP_EXEC %U
Icon=$APP_ID
Terminal=false
Categories=$APP_CATEGORIES
StartupWMClass=$APP_WMCLASS
EOF
  chmod 644 "$DESKTOP_FILE"

  # Best effort: the desktop entry still works without an icon.
  ICON_URL="$RAW_ROOT/$RELEASE_TAG/$APP_SOURCE_DIR/assets/icon.png"
  mkdir -p "$ICON_DIR" 2>/dev/null || true
  if curl -fsSL --proto '=https' --tlsv1.2 -o "$TMP_DIR/icon.png" "$ICON_URL" 2>/dev/null; then
    install -m 644 "$TMP_DIR/icon.png" "$ICON_FILE" 2>/dev/null || true
  fi

  say "Installed $APP_NAME $RELEASE_VERSION to $BINARY"
  say "Desktop entry written to $DESKTOP_FILE"

  case ":${PATH:-}:" in
    *":$BINDIR:"*) ;;
    *) warn "$BINDIR is not on PATH; run $BINARY directly or add $BINDIR to PATH" ;;
  esac
  if [ ! -e /dev/fuse ]; then
    say "Note: /dev/fuse is unavailable; if the AppImage does not start, run:"
    say "  $BINARY --appimage-extract-and-run"
  fi
  exit 0
fi

chmod 755 "$TMP_DIR"
chmod 644 "$ASSET_PATH"

say "Installing $APP_NAME $RELEASE_VERSION with $PKG_MANAGER..."
if [ "$FORMAT" = "deb" ]; then
  if [ "$(id -u)" -eq 0 ]; then
    apt-get install -y "$ASSET_PATH" || die "apt-get install failed"
  else
    sudo apt-get install -y "$ASSET_PATH" || die "apt-get install failed"
  fi
elif [ "$FORMAT" = "pacman" ]; then
  if [ "$(id -u)" -eq 0 ]; then
    pacman -U --noconfirm "$ASSET_PATH" || die "pacman -U failed"
  else
    sudo pacman -U --noconfirm "$ASSET_PATH" || die "pacman -U failed"
  fi
fi

say "Installed $APP_NAME $RELEASE_VERSION"
