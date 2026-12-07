/**
 * Request blocking: the app half of the plugin `requests` seam.
 *
 * A plugin declares an Electron URL pattern (`"*://*.youtube.com/pagead/*"`);
 * this module keeps the set of declared patterns and installs ONE
 * `session.webRequest.onBeforeRequest` listener that cancels a request matching
 * ANY of them. The kit never imports Electron, so the pattern set and the
 * listener live here, in the app.
 *
 * Pattern syntax is Electron's URL patterns, whose only wildcard is `*`. It is
 * translated to an anchored regular expression, which is all a blocking decision
 * needs: scheme, host and path all match literally except for the wildcards.
 *
 * Re-registration: Electron keeps exactly one `onBeforeRequest` listener per
 * session, so the listener is re-registered after every change — the currently
 * declared set is always what a freshly registered listener would see. With no
 * patterns left the listener is removed (`null`), so an idle session pays
 * nothing for the seam.
 */

import type { RequestBlockSeam } from "@lounge/plugin-kit";

/** Characters a pattern may not use literally; `*` is the one wildcard. */
const REGEX_SPECIALS = /[.+?^${}()|[\]\\]/gu;

/**
 * Compiles one Electron URL pattern into an anchored matcher.
 *
 * The pattern comes from plugin code, never from user input or the page: a
 * first-party plugin declares its own literals, so there is no untrusted pattern
 * to guard against.
 * `*` matches any run of characters (including `/`), which is how Electron's own
 * patterns behave for `filter.urls`.
 */
export const patternToRegExp = (pattern: string): RegExp =>
  new RegExp(
    `^${pattern.replaceAll(REGEX_SPECIALS, "\\$&").replaceAll("*", ".*")}$`,
    "u"
  );

/** The first declared pattern that matches `url`, or `undefined`. */
export const matchBlockedPattern = (
  url: string,
  patterns: Iterable<string>
): string | undefined => {
  for (const pattern of patterns) {
    if (patternToRegExp(pattern).test(url)) {
      return pattern;
    }
  }
  return undefined;
};

/** The decision the listener makes, extracted so it is testable on its own. */
export interface RequestDecision {
  /** The pattern that matched, if the request must be cancelled. */
  readonly blockedBy?: string;
}

export const decideRequest = (
  url: string,
  patterns: Iterable<string>
): RequestDecision => {
  const blockedBy = matchBlockedPattern(url, patterns);
  return blockedBy === undefined ? {} : { blockedBy };
};

/** The `onBeforeRequest` slice this module drives. */
export type RequestCallback = (response: { cancel?: boolean }) => void;

export type RequestListener = (
  details: { readonly url: string },
  callback: RequestCallback
) => void;

export interface WebRequestLike {
  readonly onBeforeRequest: (listener: RequestListener | null) => void;
}

export interface RequestBlocker extends RequestBlockSeam {
  /** Requests cancelled so far, per pattern. */
  readonly blockedCounts: () => ReadonlyMap<string, number>;
  /** Patterns declared right now, in declaration order. */
  readonly patterns: () => readonly string[];
  /** Removes the listener and forgets every pattern. */
  readonly dispose: () => void;
}

export interface RequestBlockerOptions {
  readonly webRequest: WebRequestLike;
  /** Sink for the first block of each pattern; defaults to `console.info`. */
  readonly info?: (message: string) => void;
}

/**
 * Builds the pattern set and the single web-request listener over it.
 *
 * Blocking is set membership: blocking the same pattern twice is a no-op and
 * unblocking an unknown pattern does nothing, so a plugin can re-declare its
 * patterns on every enable without accumulating state.
 */
export const createRequestBlocker = (
  options: RequestBlockerOptions
): RequestBlocker => {
  const { webRequest } = options;
  const info =
    options.info ??
    ((message: string) => {
      console.info(message);
    });
  const declared = new Set<string>();
  const counts = new Map<string, number>();

  /** One listener for every pattern: Electron would replace a second one anyway. */
  // oxlint-disable promise/prefer-await-to-callbacks -- the `onBeforeRequest` contract is `listener(details, callback)`; Electron offers no promise form.
  const listener: RequestListener = (details, callback) => {
    const { blockedBy } = decideRequest(details.url, declared);

    if (blockedBy === undefined) {
      callback({ cancel: false });
      return;
    }

    const previous = counts.get(blockedBy) ?? 0;
    counts.set(blockedBy, previous + 1);
    if (previous === 0) {
      info(`[lounge-music] blocking requests matching "${blockedBy}"`);
    }
    callback({ cancel: true });
  };
  // oxlint-enable promise/prefer-await-to-callbacks

  /**
   * Re-installs the listener for the current pattern set.
   *
   * It closes over `declared`, so the set is always current; re-registering is
   * what guarantees a single, current listener on the session. `null` detaches it
   * once nothing is blocked.
   */
  const sync = (): void => {
    webRequest.onBeforeRequest(declared.size === 0 ? null : listener);
  };

  return {
    block: (urlPattern) => {
      declared.add(urlPattern);
      sync();
    },
    blockedCounts: () => counts,
    dispose: () => {
      declared.clear();
      sync();
    },
    patterns: () => [...declared],
    unblock: (urlPattern) => {
      declared.delete(urlPattern);
      sync();
    },
  };
};
