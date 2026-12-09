/**
 * The Google sign-in origins the music window may visit besides the music page.
 *
 * YouTube Music's *Sign in* button is not an in-page dialog: it is a top-level
 * navigation to `accounts.google.com`, which then bounces through Google's own
 * properties before redirecting back to `music.youtube.com`. With the music
 * origin as the only allowed document, that navigation was cancelled and the
 * button looked dead — nothing opened, nothing was logged but a `blocked
 * navigation` line.
 *
 * So the window has exactly two kinds of document it may show: the music page,
 * and the sign-in pages of the Google account flow below. The list is closed and
 * literal, matched by parsed origin — a lookalike host that merely starts with
 * one of these is a different origin, which is the entire point of the rule
 * (same reasoning as {@link ./music-origin}).
 *
 * Deliberately NOT here: `myaccount.google.com`, the general Google account
 * console. Sign-in never needs it, and every entry is a page the app cannot
 * track, so the list stays as short as the flow allows.
 *
 * Shared by main and preload, so it stays dependency-free.
 */

/** Origins the Google account sign-in flow passes through. */
export const SIGN_IN_ORIGINS = [
  "https://accounts.google.com",
  "https://accounts.youtube.com",
  "https://consent.google.com",
  "https://consent.youtube.com",
] as const;

const ORIGINS: ReadonlySet<string> = new Set(SIGN_IN_ORIGINS);

/**
 * The one non-origin exception: YouTube's own hand-off page.
 *
 * `continue` on the sign-in form points at
 * `https://www.youtube.com/signin?action_handle_signin=true&next=<music>`, which
 * answers with a redirect to the music page. That page is a sign-in page by path
 * but the host is the whole of YouTube, so it is admitted by origin **and** an
 * exact path rather than by origin alone: `www.youtube.com/watch` stays refused.
 */
const YOUTUBE_ORIGIN = "https://www.youtube.com";
const YOUTUBE_SIGN_IN_PATH = "/signin";

/** Whether `candidate` is a URL on one of the sign-in origins. */
export const isSignInUrl = (candidate: string): boolean => {
  try {
    const url = new URL(candidate);
    if (ORIGINS.has(url.origin)) {
      return true;
    }
    return (
      url.origin === YOUTUBE_ORIGIN && url.pathname === YOUTUBE_SIGN_IN_PATH
    );
  } catch {
    return false;
  }
};
