import { isSignInUrl } from "../../shared/sign-in-origin";
/**
 * Whether the music window may follow a page-initiated navigation.
 *
 * The window shows the page, and the page is the only thing the app can track:
 * a document from anywhere else leaves a window full of content the core knows
 * nothing about. That was the rule — "the music origin or nothing" — until the
 * *Sign in* button turned out to be a plain link to Google, which the rule
 * cancelled, so the button did nothing at all (see `../shared/sign-in-origin`).
 *
 * The rule is therefore two origins wide, and it is about the transition, not
 * just the target:
 *
 * - the music page is always reachable — it is the app's home, and a window that
 *   somehow drifted must be able to come back;
 * - a sign-in page is only reachable FROM the music page or another sign-in page,
 *   so the exception cannot be used to walk a foreign document into the window.
 *
 * Everything else is refused, which keeps the window inside the two origins it
 * understands.
 *
 * Electron-free on purpose, so the transition table is testable without a
 * browser process; the caller passes the URLs it read from `webContents`.
 */
import { isYouTubeUrl } from "../../shared/youtube-origin";

/**
 * Whether a navigation from `currentUrl` to `targetUrl` may proceed.
 *
 * An empty or unparseable `currentUrl` (a window that has not loaded anything
 * yet) is neither origin, so only the music page is reachable from it. The app's
 * own `loadURL` calls never come through here — only the page's.
 */
export const mayNavigate = (currentUrl: string, targetUrl: string): boolean => {
  if (isYouTubeUrl(targetUrl)) {
    return true;
  }
  if (!isSignInUrl(targetUrl)) {
    return false;
  }
  return isYouTubeUrl(currentUrl) || isSignInUrl(currentUrl);
};
