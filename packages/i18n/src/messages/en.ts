/**
 * English UI messages for the Lounge apps.
 *
 * Flat dotted keys keep the catalogs easy to diff and let a translator see a
 * key and its wording on one line. `MessageKey` is derived from this object, so
 * every other language catalog is checked against it at compile time.
 */
const en = {
  "about.close": "Close",
  "about.detail":
    "Version {version}\n{repository}\n\nSponsorBlock is a separate program by Ajay Ramachandran and its contributors, licensed GPL-3.0. When its plugin is enabled, Lounge Watch downloads the official release and checks it against the hash the app trusts. Nothing of it is bundled.",
  "about.detailMusic": "Version {version}\n{repository}",
  "about.openRepository": "Open repository",
  "about.sponsorBlock": "SponsorBlock on GitHub",
  "about.title": "About {name}",

  "context.backToYouTube": "Back to YouTube",
  "context.backToYouTubeMusic": "Back to YouTube Music",
  "context.copy": "Copy",
  "context.copyAudioAddress": "Copy audio address",
  "context.copyImage": "Copy image",
  "context.copyImageAddress": "Copy image address",
  "context.copyLinkAddress": "Copy link address",
  "context.copyVideoAddress": "Copy video address",
  "context.cut": "Cut",
  "context.openLinkInBrowser": "Open link in browser",
  "context.paste": "Paste",
  "context.pictureInPicture": "Picture in picture",
  "context.redo": "Redo",
  "context.reload": "Reload",
  "context.resetZoom": "Reset Zoom",
  "context.saveAudioAs": "Save audio as…",
  "context.saveImageAs": "Save image as…",
  "context.saveVideoAs": "Save video as…",
  "context.selectAll": "Select All",
  "context.settings": "Settings…",
  "context.undo": "Undo",
  "context.zoomIn": "Zoom In",
  "context.zoomOut": "Zoom Out",
  "menu.about": "About {name}",
  "menu.backToYouTube": "Back to YouTube",
  "menu.backToYouTubeMusic": "Back to YouTube Music",
  "menu.file": "File",
  "menu.installUpdate": "Download and install update {version}",
  "menu.settings": "Settings…",
  "menu.view": "View",

  "plugins.debloat.description":
    "Hides parts of the site's layout you would rather not see, starting with the Shorts shelf.",
  "plugins.debloat.hideShortsShelf": "Hide the Shorts shelf",
  "plugins.debloat.name": "Debloat",

  "plugins.dimViewed.description":
    "Fades thumbnails of videos the site marks as watched.",
  "plugins.dimViewed.level": "Dim level",
  "plugins.dimViewed.level.medium": "Medium",
  "plugins.dimViewed.level.slight": "Slight",
  "plugins.dimViewed.level.strong": "Strong",
  "plugins.dimViewed.name": "Dim viewed videos",

  "plugins.disableAutoplay.applyOnce": "Only once per session",
  "plugins.disableAutoplay.blockOnLoad": "Block autoplay when the page opens",
  "plugins.disableAutoplay.blockOnNavigation":
    "Pause videos that start after a navigation you didn't ask for",
  "plugins.disableAutoplay.description":
    "Stops videos from playing by themselves: keeps the site's autoplay toggle off and pauses unattended playback.",
  "plugins.disableAutoplay.enforceAutonav":
    "Keep the site's autoplay toggle off",
  "plugins.disableAutoplay.name": "Disable autoplay",

  "plugins.gestures.description":
    "Right-drag over the player to change volume or seek, Shift + right-drag for playback speed, and right-wheel for volume.",
  "plugins.gestures.name": "Mouse gestures",
  "plugins.gestures.seek": "Right-drag left/right seeks",
  "plugins.gestures.seekSecondsPer100Px": "Seconds skipped per 100 px dragged",
  "plugins.gestures.speed": "Shift + right-drag up/down changes playback speed",
  "plugins.gestures.speedPer100Px": "Playback-rate change per 100 px dragged",
  "plugins.gestures.volume": "Right-drag up/down changes volume",
  "plugins.gestures.volumePer100Px": "Volume % per 100 px dragged",
  "plugins.gestures.wheelVolume": "Right + wheel changes volume",
  "plugins.gestures.wheelVolumeStep": "Volume % per wheel notch",

  "plugins.shortcuts.autoOpenPanel": "Open control panel automatically",
  "plugins.shortcuts.description":
    "Global media keys for play/pause, next and previous.",
  "plugins.shortcuts.name": "Media shortcuts",
  "plugins.shortcuts.next": "Next track key",
  "plugins.shortcuts.panel.active":
    "Bindings apply while the plugin is enabled.",
  "plugins.shortcuts.panel.next": "Next track",
  "plugins.shortcuts.panel.noKeys":
    "This host has no global-shortcut registry: no key is bound.",
  "plugins.shortcuts.panel.noTransport":
    "This host has no transport seam: no key is bound.",
  "plugins.shortcuts.panel.playPause": "Play/pause",
  "plugins.shortcuts.panel.previous": "Previous track",
  "plugins.shortcuts.panel.title": "Media shortcuts",
  "plugins.shortcuts.playPause": "Play/Pause key",
  "plugins.shortcuts.previous": "Previous track key",

  "plugins.sponsorblock.category.interaction": "Interaction reminder",
  "plugins.sponsorblock.category.intro": "Intro",
  "plugins.sponsorblock.category.musicOfftopic": "Non-music section",
  "plugins.sponsorblock.category.outro": "Outro",
  "plugins.sponsorblock.category.selfpromo": "Self-promotion",
  "plugins.sponsorblock.category.sponsor": "Sponsor",
  "plugins.sponsorblock.consent.buttons.decline": "Not now",
  "plugins.sponsorblock.consent.buttons.download": "Download and enable",
  "plugins.sponsorblock.consent.buttons.releasePage": "Open release page",
  "plugins.sponsorblock.consent.detail":
    "Lounge Watch will download release {tag} from {url} and compare it with the SHA-256 hash {sha256} this app ships with. Nothing is installed if the two do not match.\n\nSponsorBlock is a separate program by Ajay Ramachandran and its contributors, licensed GPL-3.0. Its own settings page cannot be opened from this app; the settings in this plugin are the ones that are reachable.",
  "plugins.sponsorblock.consent.message":
    "SponsorBlock is not part of Lounge Watch - it is downloaded from its own release page.",
  "plugins.sponsorblock.consent.title": "Enable SponsorBlock?",
  "plugins.sponsorblock.description":
    "Automatically skips non-music parts like intros, outros, or sections of music videos where the song isn't playing.",
  "plugins.sponsorblock.failed.buttons.close": "Close",
  "plugins.sponsorblock.failed.buttons.retry": "Try again",
  "plugins.sponsorblock.failed.download":
    "The release could not be downloaded. Check this machine's network connection, then try again.",
  "plugins.sponsorblock.failed.hash":
    "The downloaded file does not match the SHA-256 hash this app trusts, so nothing was written to disk. This should be reported rather than worked around.",
  "plugins.sponsorblock.failed.load":
    "The release is on disk, but Electron refused to load it into this session. The app's log has the details.",
  "plugins.sponsorblock.failed.message":
    "Release {tag} from {url} is not installed, so nothing will be skipped. The plugin stays on: try again from its settings (turn it off and on), or the next time the app starts.",
  "plugins.sponsorblock.failed.title": "SponsorBlock could not be installed",
  "plugins.sponsorblock.failed.unpack":
    "The downloaded archive could not be unpacked - the download was most likely truncated. Try again.",
  "plugins.sponsorblock.name": "SponsorBlock",
  "plugins.sponsorblock.settings.apiURL":
    "SponsorBlock API URL (built-in client)",
  "plugins.sponsorblock.settings.categories": "Categories to skip",
  "plugins.sponsorblock.settings.mode": "SponsorBlock mode",
  "plugins.sponsorblock.settings.modeExtension":
    "Official SponsorBlock extension (downloaded at runtime)",
  "plugins.sponsorblock.settings.modeNative":
    "Built-in client (public SponsorBlock API)",

  "plugins.watchLater.button.remove": "Remove from Watch Later",
  "plugins.watchLater.button.removeFailed":
    "Could not remove from Watch Later - try again",
  "plugins.watchLater.button.save": "Save to Watch Later",
  "plugins.watchLater.button.saveFailed":
    "Could not save to Watch Later - try again",
  "plugins.watchLater.button.signedOut":
    "Not signed in to YouTube - sign in to use Watch Later",
  "plugins.watchLater.description":
    "Mirrors your Watch Later list into a local database: search, filter and group it by how much you have watched",
  "plugins.watchLater.filter.all": "All ({count})",
  "plugins.watchLater.filter.inProgress": "Continue watching",
  "plugins.watchLater.filter.label": "Filter Watch Later",
  "plugins.watchLater.filter.unwatched": "Unwatched",
  "plugins.watchLater.filter.watched": "Watched",
  "plugins.watchLater.name": "Watch Later",
  "plugins.watchLater.row.inProgress": "Continue watching",
  "plugins.watchLater.row.percent": "{percent}% watched",
  "plugins.watchLater.row.saved": "saved {date}",
  "plugins.watchLater.row.title":
    "Watch progress from the app's own tracking and the site's resume bar",
  "plugins.watchLater.row.unwatched": "Unwatched",
  "plugins.watchLater.row.watched": "Watched",
  "plugins.watchLater.search.clear": "Clear search",
  "plugins.watchLater.search.label": "Search Watch Later",
  "plugins.watchLater.search.placeholder":
    "Search title, channel or description…",
  "plugins.watchLater.settings.dimSaved": "Fade videos already in Watch Later",
  "plugins.watchLater.settings.enhancePage": "Enhance the Watch Later page",
  "plugins.watchLater.settings.enrichMetadata": "Fetch descriptions and tags",
  "plugins.watchLater.settings.interval": "Sync every",
  "plugins.watchLater.settings.interval.0": "Manually only",
  "plugins.watchLater.settings.interval.1440": "24 hours",
  "plugins.watchLater.settings.interval.15": "15 minutes",
  "plugins.watchLater.settings.interval.360": "6 hours",
  "plugins.watchLater.settings.interval.60": "1 hour",
  "plugins.watchLater.settings.level.medium": "Noticeably",
  "plugins.watchLater.settings.level.slight": "Slightly",
  "plugins.watchLater.settings.level.strong": "Strongly",
  "plugins.watchLater.settings.requestsPerSecond":
    "Requests per second while syncing",
  "plugins.watchLater.settings.savedOpacity": "How much saved videos fade",
  "plugins.watchLater.settings.showHoverButton":
    "Show the save button on thumbnails",
  "plugins.watchLater.settings.syncOnStart": "Sync when the app starts",
  "plugins.watchLater.status.emptyPage":
    "YouTube returned an empty list - sync again",
  "plugins.watchLater.status.failed": "Could not read the local index",
  "plugins.watchLater.status.lastError": "Last sync failed: {error}",
  "plugins.watchLater.status.mirrored": "{count} mirrored",
  "plugins.watchLater.status.mirroredOf": "{items} of {total} mirrored",
  "plugins.watchLater.status.signedOut":
    "Not signed in to YouTube - sign in to read or save Watch Later",
  "plugins.watchLater.sync.now": "Sync now",
  "plugins.watchLater.sync.progress":
    "{items} of {total} entries (page {pages})",
  "plugins.watchLater.sync.reconciling": "Reconciling…",
  "plugins.watchLater.sync.running": "Syncing…",

  "settings.coreEmpty": "No core plugins installed.",
  "settings.corePlugins": "Core plugins",
  "settings.externalEmpty": "No external plugins installed.",
  "settings.externalPlugins": "External plugins",
  "settings.general": "General",
  "settings.options": "Options",
  "settings.appearance": "Appearance",
  "settings.appearanceCustomTheme": "Custom theme",
  "settings.appearanceCustomThemeDescription":
    "Use the colors from theme.json in the app's data folder to theme the interface and pages.",
  "settings.appearanceMode": "Color mode",
  "settings.appearanceModeDark": "Dark",
  "settings.appearanceModeDescription":
    "Choose the built-in light or dark look, or follow the system setting. A custom theme supplies its own mode.",
  "settings.appearanceModeLight": "Light",
  "settings.appearanceModeSystem": "System",
  "settings.appearanceUseCustomTheme": "Use custom theme",
  "settings.app": "App",
  "settings.autoHideMenu": "Auto-hide menu bar",
  "settings.close": "Close settings",
  "settings.confirmEnable": "Confirm enable",
  "settings.confirmTitle":
    "This plugin injects into the page — click again to enable it",
  "settings.connecting": "connecting…",
  "settings.disabled": "Disabled",
  "settings.disablePlugin": "Disable plugin",
  "settings.disabling": "disabling {plugin}…",
  "settings.domWarning":
    "Injects into the page — more likely to break when YouTube changes. If it breaks, open an issue at https://github.com/erikenz/lounge/issues",
  "settings.enabled": "Enabled",
  "settings.enablePlugin": "Enable plugin",
  "settings.enabling": "enabling {plugin}…",
  "settings.failedToStart": "Failed to start: {reason}",
  "settings.language": "Language",
  "settings.languageDescription":
    "The language of menus and the settings dialog.",
  "settings.menuBar": "Menu bar",
  "settings.menuBarDescription":
    "The application menu sits at the top of the window. Auto-hide keeps it out of the way until you press Alt.",
  "settings.multiPlaceholder": "Type to add…",
  "settings.noSettings": "No editable settings.",
  "settings.openPanel": "Open panel",
  "settings.openPanelTitle": "Open this plugin's panel",
  "settings.plugins": "Plugins",
  "settings.rejected": "{action} rejected: {message}",
  "settings.reset": "Reset to defaults",
  "settings.resetting": "resetting {plugin}…",
  "settings.resetTitle":
    "Reset this plugin's settings to their schema defaults",
  "settings.resume": "Resume where you left off",
  "settings.resumeDescription":
    "Open the last page you were on when the app starts. Window size and position are always remembered.",
  "settings.resumeOnStart": "Remember the last page",
  "settings.searchPlaceholder": "Type to search…",
  "settings.title": "Settings",

  "update.available": "Version {version} is available.",
  "update.availableFallback": "An update is available.",
  "update.check": "Check for updates",
  "update.checkOnStart": "Check for updates on start",
  "update.checkTitle": "Check GitHub Releases for a newer version",
  "update.checking": "Checking…",
  "update.checkUnavailableTitle": "Updates are not available in this build",
  "update.description":
    "Checks GitHub Releases for a new version. Nothing is downloaded or installed without your action.",
  "update.downloadAndInstall": "Download & install",
  "update.downloading": "Downloading version {version}…",
  "update.downloadingProgress": "Downloading version {version}… ({percent}%)",
  "update.error": "Update failed: {error}",
  "update.idle": "Not checked yet.",
  "update.installedVersion": "Installed version {version}",
  "update.installing": "Installing version {version} and restarting…",
  "update.releaseNotes": "Release notes on GitHub",
  "update.retry": "Retry download",
  "update.title": "Updates",
  "update.toast.availableBody":
    "{app} {version} is available. Downloading installs it and restarts the app.",
  "update.toast.availableTitle": "Update available",
  "update.toast.dismiss": "Dismiss",
  "update.toast.downloadAndInstall": "Download & install",
  "update.toast.downloadingBody": "Downloading {app} {version}…",
  "update.toast.downloadingBodyProgress":
    "Downloading {app} {version}… {percent}%",
  "update.toast.downloadingLabel": "Downloading…",
  "update.toast.downloadingLabelProgress": "Downloading {percent}%",
  "update.toast.downloadingTitle": "Downloading update",
  "update.toast.errorBody": "{app} {version}: {error}",
  "update.toast.errorFallback": "{app} {version} could not be installed.",
  "update.toast.errorTitle": "Update failed",
  "update.toast.installingBody":
    "{app} {version} is installing. The app will restart.",
  "update.toast.installingLabel": "Restarting…",
  "update.toast.installingTitle": "Installing update",
  "update.toast.releaseNotes": "Release notes",
  "update.toast.retry": "Retry",
  "update.unavailable":
    "In-app updates are for AppImage, signed macOS and Windows builds. Please update this install through your package manager or GitHub Releases.",
  "update.upToDate": "Version {version} is up to date.",
} as const;

export default en;
