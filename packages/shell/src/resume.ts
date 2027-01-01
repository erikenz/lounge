/**
 * Resuming the page the window was on at the next start.
 *
 * The decision (saved URL or the app's home) and the debounced writer live here
 * over a small window seam, so URL validation and persistence are testable
 * without Electron. Each app supplies its own origin rule and BrowserWindow
 * wiring, and knows where the config value is stored.
 */
export interface ResumePreference {
  readonly enabled: boolean;
  readonly lastUrl?: string;
}

/**
 * The URL the window should open at: the saved last page when resume is enabled
 * and the URL still passes the app's origin rule, otherwise the home fallback.
 */
export const resumeStartupUrl = (
  preference: ResumePreference | undefined,
  isAllowed: (url: string) => boolean,
  fallback: string
): string => {
  if (preference?.enabled !== true) {
    return fallback;
  }
  const candidate = preference.lastUrl;
  if (candidate === undefined || candidate === "") {
    return fallback;
  }
  return isAllowed(candidate) ? candidate : fallback;
};

export interface ResumeStoreLike {
  /** Whether the option is currently on; changes are read at write time. */
  readonly enabled: () => boolean;
  /** Persists one page URL. */
  readonly saveUrl: (url: string) => void;
}

/** The window events and read the binder needs, without Electron types. */
export interface ResumeWindowSeam {
  /** The window's current page URL, or undefined once the window is gone. */
  readonly currentUrl: () => string | undefined;
  /** Subscribes to main-frame navigations, including in-page route changes. */
  readonly onNavigate: (listener: (url: string) => void) => void;
  /** Runs before the window is destroyed. */
  readonly onClose: (listener: () => void) => void;
}

export interface PageResumeBinder {
  /** Starts tracking one window; replaces any previous window's binding. */
  readonly bind: (window: ResumeWindowSeam) => void;
  /**
   * Saves the window's current page immediately, used when the option turns on
   * mid-session so the page already open is the one that resumes.
   */
  readonly capture: (window: ResumeWindowSeam) => void;
  /** Writes a pending page now; shutdown calls this before tearing down the store. */
  readonly flush: () => void;
}

/** Long enough to coalesce SPA navigation bursts into one config write. */
export const RESUME_DEBOUNCE_MS = 400;

export const createPageResumeBinder = (
  store: ResumeStoreLike,
  isAllowed: (url: string) => boolean
): PageResumeBinder => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pendingUrl: string | undefined;

  const cancel = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const writePending = (): void => {
    cancel();
    const url = pendingUrl;
    pendingUrl = undefined;
    if (url === undefined || !store.enabled()) {
      return;
    }
    store.saveUrl(url);
  };

  const schedule = (): void => {
    cancel();
    timer = setTimeout(() => {
      timer = undefined;
      writePending();
    }, RESUME_DEBOUNCE_MS);
  };

  return {
    bind: (window) => {
      cancel();
      pendingUrl = undefined;
      window.onNavigate((url) => {
        if (!store.enabled() || !isAllowed(url)) {
          return;
        }
        pendingUrl = url;
        schedule();
      });
      window.onClose(writePending);
    },
    capture: (window) => {
      if (!store.enabled()) {
        return;
      }
      const url = window.currentUrl();
      if (url === undefined) {
        return;
      }
      pendingUrl = isAllowed(url) ? url : undefined;
      writePending();
    },
    flush: writePending,
  };
};
