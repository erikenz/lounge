/**
 * The music page's origin, defined once for every rule that keys on it.
 *
 * Navigation, popups, state-snapshot targeting, transport targeting and the
 * preload's video hook all answer the same question — "is this the music page?" —
 * and they must not disagree. They did: the snapshot rule compared parsed
 * origins while the transport rule compared URL prefixes, so
 * `https://music.youtube.com.evil.test/` was a transport target and not a
 * snapshot target.
 *
 * The comparison is by parsed origin, never by prefix or substring: a lookalike
 * host that merely starts with the music origin is a different origin, which is
 * the entire point of the rule. A URL that does not parse is never the music page.
 *
 * Shared by main and preload, so it stays dependency-free.
 */

/** Origin of the music page; the only remote document the app ever loads. */
export const MUSIC_ORIGIN = "https://music.youtube.com";

/** Whether `candidate` is a URL on the music origin. */
export const isMusicUrl = (candidate: string): boolean => {
  try {
    return new URL(candidate).origin === MUSIC_ORIGIN;
  } catch {
    return false;
  }
};

/** Whether `candidate` is the YouTube Music home page (root of the origin). */
export const isMusicHomeUrl = (candidate: string): boolean => {
  try {
    const url = new URL(candidate);
    return url.origin === MUSIC_ORIGIN && url.pathname === "/";
  } catch {
    return false;
  }
};
