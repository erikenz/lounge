/**
 * The Google sign-in origins the watch window may visit besides YouTube.
 *
 * YouTube's *Sign in* flow is a top-level navigation to `accounts.google.com`
 * that bounces through Google's own properties before redirecting back to
 * `www.youtube.com`. The list is closed and literal, matched by parsed origin —
 * a lookalike host that merely starts with one of these is a different origin.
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

/** Whether `candidate` is a URL on one of the sign-in origins. */
export const isSignInUrl = (candidate: string): boolean => {
  try {
    return ORIGINS.has(new URL(candidate).origin);
  } catch {
    return false;
  }
};
