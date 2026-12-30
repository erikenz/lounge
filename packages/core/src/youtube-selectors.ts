/**
 * YouTube and YouTube Music DOM selectors shared by Lounge apps and plugins.
 *
 * Page markup is not a public contract: keep every selector that finds or
 * injects into YouTube's own nodes here so one upstream DOM change is patched
 * in one place. The object is plain data (strings and arrays) so page-serialised
 * scripts can receive it as JSON — `Function.prototype.toString()` does not
 * carry module imports into the page.
 */
const joinSelectors = (...selectors: readonly string[]): string =>
  selectors.join(", ");

export const YOUTUBE_SELECTORS = {
  events: {
    navigateFinish: "yt-navigate-finish",
  },
  media: {
    video: "video",
  },
  watch: {
    /** Video cards in the home feed, search results and playlist panels. */
    videoCardSelector: joinSelectors(
      "ytd-rich-item-renderer",
      "ytd-video-renderer",
      "ytd-grid-video-renderer",
      "ytd-compact-video-renderer",
      "ytd-playlist-video-renderer",
      "ytd-playlist-panel-video-renderer",
      "yt-lockup-view-model"
    ),
    /** Rows of the Watch Later / playlist lists. */
    playlistRowSelector: joinSelectors(
      "ytd-playlist-video-renderer",
      "ytd-playlist-panel-video-renderer",
      "yt-lockup-view-model"
    ),
    /** Clickable thumbnail hosts used to attach the save button. */
    thumbnailHostSelector: joinSelectors(
      "ytd-thumbnail",
      "a#thumbnail",
      "yt-thumbnail-view-model",
      "ytThumbnailViewModelHost",
      "a.ytLockupViewModelContentImage",
      "a.yt-lockup-view-model__content-image"
    ),
    /** Media boxes inside a card, used to measure the hover target. */
    mediaSelector: joinSelectors(
      "ytd-thumbnail",
      "yt-thumbnail-view-model",
      "a#thumbnail",
      "#thumbnail",
      "#mouseover-overlay",
      "img"
    ),
    previewSelector: "ytd-video-preview",
    sortControlSelector: joinSelectors(
      "yt-sort-filter-sub-menu-renderer",
      "ytd-sort-filter-sub-menu-renderer",
      "#sort-filter-menu",
      "chip-view-model"
    ),
    sortHeaderSelector: "#header",
    playlistListSelector: "ytd-playlist-video-list-renderer",
    watchLinkSelector: 'a[href*="watch"]',
    shortsLinkSelector: "a[href*='/shorts/']",
    watchVideoLinkSelector: 'a[href*="/watch?v="]',
    /** Anchors inside a row that carry its metadata, in fallback order. */
    rowMetaFallbacks: ["#meta", "#details", "#content"] as const,
    videoIdAttributeSelector: "[data-video-id]",
    shortsShelfSelector: joinSelectors(
      "ytd-rich-shelf-renderer[is-shorts]",
      "ytd-rich-shelf-renderer:has(ytm-shorts-lockup-view-model)"
    ),
    watchedBadgeSelector: "ytd-thumbnail-overlay-playback-status-renderer",
    durationSelector: joinSelectors(
      "ytd-thumbnail-overlay-time-status-renderer",
      "yt-thumbnail-badge-view-model",
      ".ytThumbnailBottomOverlayViewModelBadgeContainer"
    ),
    watchedProgressSelector: joinSelectors(
      "[class*='WatchedProgressBarSegment']",
      "[class*='ResumePlaybackProgress']",
      "#progress"
    ),
    gestureSurfaceSelector: joinSelectors(
      "#movie_player",
      ".html5-video-player",
      "#player",
      "video"
    ),
    gestureControlSelector: joinSelectors(
      "button",
      "input",
      "select",
      "textarea",
      "[contenteditable='true']",
      "[role='slider']",
      ".ytp-chrome-bottom",
      ".ytp-chrome-top",
      ".ytp-popup",
      ".ytp-settings-menu"
    ),
    autoplayLinkSelector: joinSelectors(
      "a",
      "ytd-thumbnail",
      "yt-thumbnail-view-model",
      "yt-lockup-view-model",
      "ytd-video-renderer"
    ),
    autonavToggleSelector: ".ytp-autonav-toggle-button",
  },
  music: {
    playerBarSelector: "ytmusic-player-bar",
    rightControlsSelector: "#right-controls",
    /** Fallback chain for the player-bar area buttons attach inside. */
    playerBarContainerFallbacks: [
      "#right-controls",
      "ytmusic-player-bar",
    ] as const,
    /** Fallback chain for the player bar's three-dot menu trigger. */
    playerBarMenuFallbacks: [
      "ytmusic-player-bar ytmusic-menu-renderer.menu",
      "ytmusic-player-bar ytmusic-menu-renderer",
    ] as const,
    /** Fallback chain for the more button on older player bars. */
    playerBarMoreFallbacks: [
      "ytmusic-player-bar #more-button",
      "ytmusic-player-bar .expand-button",
    ] as const,
    /** Fallback chain for the volume control next to the menu button. */
    playerBarVolumeFallbacks: [
      "ytmusic-player-bar #volume-slider",
      "ytmusic-player-bar tp-yt-paper-slider.volume-slider",
    ] as const,
    /** The player bar's volume icon button (left of repeat/shuffle). */
    volumeIconFallbacks: [
      "ytmusic-player-bar .right-controls-buttons yt-icon-button.volume",
      "ytmusic-player-bar yt-icon-button.volume",
      "ytmusic-player-bar #expand-volume",
    ] as const,
    /** Fallback chain for YouTube Music's native volume slider. */
    volumeSliderFallbacks: [
      "tp-yt-paper-slider#volume-slider",
      "ytmusic-player-bar #volume-slider",
      "#volume-slider",
      "tp-yt-paper-slider#volume",
      "ytmusic-player-bar #volume",
      "#volume",
      "ytmusic-player-bar tp-yt-paper-slider",
    ] as const,
    /** Fallback chain for the player bar's dislike control. */
    dislikeButtonFallbacks: [
      "#button-shape-dislike button",
      "#button-shape-dislike",
      "ytmusic-like-button-renderer #button-shape-dislike",
      '[aria-label*="Dislike" i]',
      '[title*="Dislike" i]',
    ] as const,
    /** Row renderers hidden by the disliked-track filter. */
    listItemRenderers: [
      "ytmusic-responsive-list-item-renderer",
      "ytmusic-player-queue-item",
      "ytmusic-two-row-item-renderer",
      "ytmusic-multi-row-list-item-renderer",
      "ytmusic-playlist-panel-video-wrapper-renderer",
    ] as const,
    menu: {
      popupSelector: "ytmusic-menu-popup-renderer",
      closeButtonSelector: "#hidden-close-button",
      listboxSelector: "tp-yt-paper-listbox#items",
      playlistTriggerSelector: joinSelectors(
        "ytmusic-editable-playlist-detail-header-renderer ytmusic-menu-renderer button",
        "ytmusic-responsive-header-renderer .action-buttons ytmusic-menu-renderer button"
      ),
    },
    explore: {
      shelfSelector: "ytmusic-carousel-shelf-renderer",
      headerSelector: "ytmusic-carousel-shelf-basic-header-renderer",
      headerButtonGroupSelector: ".button-group",
      headerTitleSelector: ".title",
      moreContentButtonSelector: "#more-content-button",
    },
    videoToggle: {
      songVideoSelector: "#song-video",
      songImageSelector: "#song-image",
      songVideoMediaSelector: joinSelectors(
        "#song-video video",
        "#song-video .html5-video-player"
      ),
      playerSelector: "ytmusic-player",
      playerPageSelector: "ytmusic-player-page",
      avToggleSelector: "ytmusic-av-toggle",
    },
    lyrics: {
      paneSelector: "#tab-renderer",
      paneTagSelector: "ytmusic-tab-renderer",
      tabHeaderSelector: ".tab-header",
      tabContainerSelector: "tp-yt-paper-tab",
      playerSelector: "#movie_player",
    },
  },
} as const;

export type YoutubeSelectors = typeof YOUTUBE_SELECTORS;
