/**
 * The in-page half of `video-toggle`.
 *
 * Follows the approach proven by Pear Desktop's video-toggle plugin: drive
 * YouTube Music's own player attributes instead of resolving alternate uploads.
 * `playback-mode` is `ATV_PREFERRED` for the song/cover view and
 * `OMV_PREFERRED` for the video view; the `#song-video` / `#song-image` nodes
 * are toggled alongside it, and YTM's own Song/Video switcher is re-enabled so
 * the listener can still switch per track.
 */
import { YOUTUBE_SELECTORS } from "@lounge/core";

export const VIDEO_TOGGLE_STATE = "__loungeVideoToggle";

export const VIDEO_MODES = ["song", "video"] as const;
export type VideoMode = (typeof VIDEO_MODES)[number];
export const DEFAULT_VIDEO_MODE: VideoMode = "song";

export const renderVideoToggleScript = (mode: VideoMode): string => `(() => {
  const STATE_KEY = ${JSON.stringify(VIDEO_TOGGLE_STATE)};
  const YTM = ${JSON.stringify(YOUTUBE_SELECTORS.music.videoToggle)};
  const DEFAULT_MODE = ${JSON.stringify(mode)};
  const previous = globalThis[STATE_KEY];
  if (previous && typeof previous.teardown === "function") {
    previous.teardown();
  }
  const doc = document;
  const USER_GRACE_MS = 1500;
  let lastUserToggle = 0;
  const onUserToggle = () => {
    lastUserToggle = Date.now();
  };
  doc.addEventListener("click", onUserToggle, true);

  const tracked = new Map();
  const remember = (element) => {
    if (element && !tracked.has(element)) {
      tracked.set(element, {
        display: element.style.display,
        playbackMode: element.getAttribute("playback-mode"),
      });
    }
  };
  const hasVideoForTrack = () =>
    Boolean(doc.querySelector(YTM.songVideoMediaSelector));

  const applyMode = (songMode) => {
    doc.querySelectorAll(YTM.playerSelector).forEach((player) => {
      remember(player);
      player.setAttribute("playback-mode", songMode ? "ATV_PREFERRED" : "OMV_PREFERRED");
    });
    const video = doc.querySelector(YTM.songVideoSelector);
    if (video) {
      remember(video);
      video.style.display = songMode ? "none" : "block";
    }
    const image = doc.querySelector(YTM.songImageSelector);
    if (image) {
      remember(image);
      image.style.display = songMode ? "block" : "none";
    }
    doc.querySelectorAll(YTM.playerPageSelector).forEach((page) => {
      page.setAttribute("has-av-switcher", "");
    });
    doc.querySelectorAll(YTM.avToggleSelector).forEach((toggle) => {
      toggle.removeAttribute("toggle-disabled");
    });
  };

  const desiredSongMode = () => DEFAULT_MODE !== "video" || !hasVideoForTrack();
  const apply = () => {
    applyMode(desiredSongMode());
  };
  apply();

  const observer = new MutationObserver(() => {
    if (Date.now() - lastUserToggle < USER_GRACE_MS) {
      return;
    }
    const player = doc.querySelector(YTM.playerSelector);
    if (!player) {
      return;
    }
    const desired = desiredSongMode() ? "ATV_PREFERRED" : "OMV_PREFERRED";
    if (player.getAttribute("playback-mode") !== desired) {
      applyMode(desired === "ATV_PREFERRED");
    }
  });
  observer.observe(doc.body, {
    attributeFilter: ["playback-mode", "src"],
    attributes: true,
    subtree: true,
  });

  globalThis[STATE_KEY] = {
    teardown: () => {
      observer.disconnect();
      doc.removeEventListener("click", onUserToggle, true);
      for (const [element, original] of tracked) {
        if (original.playbackMode === null) {
          element.removeAttribute("playback-mode");
        } else {
          element.setAttribute("playback-mode", original.playbackMode);
        }
        element.style.display = original.display;
      }
      tracked.clear();
    },
  };
})();`;

export const renderVideoToggleTeardownScript = (): string => `(() => {
  const key = ${JSON.stringify(VIDEO_TOGGLE_STATE)};
  const state = globalThis[key];
  if (state && typeof state.teardown === "function") {
    state.teardown();
  }
  delete globalThis[key];
})();`;
