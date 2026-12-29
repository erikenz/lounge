/**
 * The YouTube watch page origin, defined once for every rule that keys on it.
 *
 * Navigation, popups, snapshot targeting, transport targeting and the
 * preload's video hook answer the same question — "is this the watch page?" —
 * and must not disagree. The comparison is by parsed origin, never by prefix:
 * a lookalike host that merely starts with the YouTube origin is a different
 * origin. A URL that does not parse is never the watch page.
 */

/** Origin of the watch page; the only remote document the app itself loads. */
export const YOUTUBE_ORIGIN = "https://www.youtube.com";

/** Whether `candidate` is a URL on the watch origin. */
export const isYouTubeUrl = (candidate: string): boolean => {
  try {
    return new URL(candidate).origin === YOUTUBE_ORIGIN;
  } catch {
    return false;
  }
};

/** Whether `candidate` is the YouTube home page (root of the watch origin). */
export const isYouTubeHomeUrl = (candidate: string): boolean => {
  try {
    const url = new URL(candidate);
    return url.origin === YOUTUBE_ORIGIN && url.pathname === "/";
  } catch {
    return false;
  }
};
