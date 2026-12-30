import { describe, expect, it } from "vitest";

import { YOUTUBE_SELECTORS } from "./youtube-selectors";

describe("shared YouTube selectors", () => {
  it("keeps the shared page hooks and selector groups non-empty", () => {
    expect(YOUTUBE_SELECTORS.events.navigateFinish).toBe("yt-navigate-finish");
    expect(YOUTUBE_SELECTORS.media.video).toBe("video");

    const { watch, music } = YOUTUBE_SELECTORS;
    for (const selectors of [
      watch.videoCardSelector,
      watch.playlistRowSelector,
      watch.thumbnailHostSelector,
      watch.mediaSelector,
      watch.sortControlSelector,
      watch.shortsShelfSelector,
      watch.durationSelector,
      watch.watchedProgressSelector,
      watch.gestureSurfaceSelector,
      watch.gestureControlSelector,
      watch.autoplayLinkSelector,
    ]) {
      expect(selectors.trim()).not.toBe("");
    }

    expect(watch.videoCardSelector).toContain("yt-lockup-view-model");
    expect(watch.shortsShelfSelector).toContain("ytd-rich-shelf-renderer");

    for (const fallbacks of [
      music.playerBarContainerFallbacks,
      music.playerBarMenuFallbacks,
      music.playerBarMoreFallbacks,
      music.playerBarVolumeFallbacks,
      music.volumeIconFallbacks,
      music.volumeSliderFallbacks,
      music.dislikeButtonFallbacks,
      music.listItemRenderers,
    ]) {
      expect(fallbacks.length).toBeGreaterThan(0);
      expect(fallbacks.every((entry) => entry.trim() !== "")).toBe(true);
    }

    expect(music.menu.popupSelector).toBe("ytmusic-menu-popup-renderer");
    expect(music.videoToggle.songVideoSelector).toBe("#song-video");
    expect(music.lyrics.paneSelector).toBe("#tab-renderer");
  });
});
