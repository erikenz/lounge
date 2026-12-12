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
 * Native URL filtering: the whole declared set is handed to Electron as a
 * `{ urls: [...] }` filter on registration, so Chromium's NetworkService drops
 * non-matching requests in C++ and the JavaScript listener only ever sees URLs
 * that match some pattern (audio chunks, scripts and everything else bypass the
 * callback entirely).
 *
 * Precompiled matchers: each pattern is compiled to a `RegExp` once, when it is
 * first seen (cached in a `Map`), never inside the per-request listener.
 *
 * Coalesced re-registration: Electron keeps exactly one `onBeforeRequest`
 * listener per session, so any pattern change re-registers it. A plugin that
 * declares N patterns at enable time would otherwise register N times, so the
 * re-registration is microtask-coalesced: `block`/`unblock` only record the
 * change, and ONE registration with the current set runs before the next task.
 * Microtasks drain before any network request can fire, so a declared pattern is
 * always registered before the first request that could match it. With no
 * patterns left the listener is removed (`null`), so a session with the seam
 * disabled pays nothing for it.
 */

import type { RequestBlockSeam } from "@lounge/plugin-kit";
import type { WebRequest } from "electron";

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

/** Electron's `WebRequestFilter` slice this seam uses: include patterns. */
export interface RequestUrlFilter {
  readonly urls: readonly string[];
}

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
  /**
   * Electron's two overloads on one seam: `({ urls }, listener)` registers the
   * listener behind a native URL filter; `(null)` detaches every listener.
   */
  readonly onBeforeRequest: (
    filter: RequestUrlFilter | null,
    listener?: RequestListener | null
  ) => void;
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
 * Adapts the real `session.webRequest` object to {@link WebRequestLike}.
 *
 * Electron exposes `onBeforeRequest` as two method overloads, and a structural
 * arrow-property seam cannot be assigned from it (the parameter types are
 * checked strictly, and the filter overload rejects `null`). The adapter is the
 * one place that names both overloads: `(null)` forwards as Electron's detach
 * call, a filter forwards as a filtered registration. The Electron type is
 * imported type-only, so the module still never loads Electron.
 */
export const toWebRequestLike = (webRequest: WebRequest): WebRequestLike => ({
  onBeforeRequest: (filter, listener) => {
    if (filter === null) {
      webRequest.onBeforeRequest(null);
      return;
    }
    webRequest.onBeforeRequest({ urls: [...filter.urls] }, listener ?? null);
  },
});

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
  /** One compiled matcher per declared pattern, built once when first seen. */
  const matchers = new Map<string, RegExp>();

  const matcherFor = (pattern: string): RegExp => {
    let compiled = matchers.get(pattern);
    if (compiled === undefined) {
      compiled = patternToRegExp(pattern);
      matchers.set(pattern, compiled);
    }
    return compiled;
  };

  /** The first declared pattern that matches `url`, or `undefined`. */
  const matchDeclared = (url: string): string | undefined => {
    for (const pattern of declared) {
      if (matcherFor(pattern).test(url)) {
        return pattern;
      }
    }
    return undefined;
  };

  /** One listener for every pattern: Electron would replace a second one anyway. */
  // oxlint-disable promise/prefer-await-to-callbacks -- the `onBeforeRequest` contract is `listener(details, callback)`; Electron offers no promise form.
  const listener: RequestListener = (details, callback) => {
    const blockedBy = matchDeclared(details.url);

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
   * Re-registers the listener for the current pattern set, coalesced.
   *
   * A change only records itself here; ONE registration — with the native
   * `{ urls }` filter set to the currently declared patterns, or `null` when
   * nothing is blocked — runs in a microtask, before the next task and therefore
   * before any request that could depend on it. A plugin declaring N patterns in
   * one enable registers the native filter once instead of once per pattern.
   */
  let syncQueued = false;
  const sync = (): void => {
    if (syncQueued) {
      return;
    }
    syncQueued = true;
    queueMicrotask(() => {
      syncQueued = false;
      if (declared.size === 0) {
        webRequest.onBeforeRequest(null);
        return;
      }
      webRequest.onBeforeRequest({ urls: [...declared] }, listener);
    });
  };

  return {
    block: (urlPattern) => {
      declared.add(urlPattern);
      sync();
    },
    blockedCounts: () => counts,
    dispose: () => {
      declared.clear();
      matchers.clear();
      sync();
    },
    patterns: () => [...declared],
    unblock: (urlPattern) => {
      declared.delete(urlPattern);
      sync();
    },
  };
};
