import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createPageResumeBinder,
  RESUME_DEBOUNCE_MS,
  resumeStartupUrl,
} from "./resume";
import type { ResumeStoreLike, ResumeWindowSeam } from "./resume";

const isMusicPage = (url: string): boolean =>
  url.startsWith("https://music.youtube.com/");

const createWindowSeam = (
  initialUrl: string | undefined
): {
  readonly seam: ResumeWindowSeam;
  readonly close: () => void;
  readonly navigate: (url: string) => void;
  readonly currentUrl: () => string | undefined;
} => {
  let url = initialUrl;
  const navigateListeners: ((url: string) => void)[] = [];
  const closeListeners: (() => void)[] = [];
  return {
    close: () => {
      for (const listener of closeListeners) {
        listener();
      }
    },
    currentUrl: () => url,
    navigate: (next) => {
      url = next;
      for (const listener of navigateListeners) {
        listener(next);
      }
    },
    seam: {
      currentUrl: () => url,
      onClose: (listener) => {
        closeListeners.push(listener);
      },
      onNavigate: (listener) => {
        navigateListeners.push(listener);
      },
    },
  };
};

const createStore = (
  options: { readonly enabled?: boolean } = {}
): {
  readonly saved: string[];
  readonly store: ResumeStoreLike;
  readonly setEnabled: (enabled: boolean) => void;
} => {
  let enabled = options.enabled ?? true;
  const saved: string[] = [];
  return {
    saved,
    setEnabled: (value) => {
      enabled = value;
    },
    store: {
      enabled: () => enabled,
      saveUrl: (url) => {
        saved.push(url);
      },
    },
  };
};

describe(resumeStartupUrl, () => {
  it("returns the fallback when resume is off or nothing was saved", () => {
    expect(resumeStartupUrl(undefined, isMusicPage, "home")).toBe("home");
    expect(
      resumeStartupUrl(
        { enabled: false, lastUrl: "https://music.youtube.com/watch" },
        isMusicPage,
        "home"
      )
    ).toBe("home");
    expect(resumeStartupUrl({ enabled: true }, isMusicPage, "home")).toBe(
      "home"
    );
    expect(
      resumeStartupUrl({ enabled: true, lastUrl: "" }, isMusicPage, "home")
    ).toBe("home");
  });

  it("returns the saved page when resume is on and the URL still qualifies", () => {
    const url = "https://music.youtube.com/watch?v=abc";

    expect(
      resumeStartupUrl({ enabled: true, lastUrl: url }, isMusicPage, "home")
    ).toBe(url);
  });

  it("falls back when the saved URL fails the app's origin rule", () => {
    expect(
      resumeStartupUrl(
        { enabled: true, lastUrl: "https://accounts.google.com/signin" },
        isMusicPage,
        "home"
      )
    ).toBe("home");
    expect(
      resumeStartupUrl(
        { enabled: true, lastUrl: "not a url" },
        isMusicPage,
        "home"
      )
    ).toBe("home");
  });
});

describe(createPageResumeBinder, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("persists an allowed page after the debounce, coalescing bursts", () => {
    vi.useFakeTimers();
    const { saved, store } = createStore();
    const window = createWindowSeam("https://music.youtube.com/");
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    window.navigate("https://music.youtube.com/watch?v=1");
    window.navigate("https://music.youtube.com/watch?v=2");

    expect(saved).toStrictEqual([]);

    vi.advanceTimersByTime(RESUME_DEBOUNCE_MS);

    expect(saved).toStrictEqual(["https://music.youtube.com/watch?v=2"]);
  });

  it("ignores navigation outside the app's origin", () => {
    vi.useFakeTimers();
    const { saved, store } = createStore();
    const window = createWindowSeam("https://music.youtube.com/");
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    window.navigate("https://accounts.google.com/signin");
    vi.advanceTimersByTime(RESUME_DEBOUNCE_MS);

    expect(saved).toStrictEqual([]);
  });

  it("does not write while the option is off", () => {
    vi.useFakeTimers();
    const { saved, store } = createStore({ enabled: false });
    const window = createWindowSeam("https://music.youtube.com/");
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    window.navigate("https://music.youtube.com/watch?v=1");
    vi.advanceTimersByTime(RESUME_DEBOUNCE_MS);

    expect(saved).toStrictEqual([]);
  });

  it("drops a pending page if the option is turned off before the write", () => {
    vi.useFakeTimers();
    const { saved, setEnabled, store } = createStore();
    const window = createWindowSeam("https://music.youtube.com/");
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    window.navigate("https://music.youtube.com/watch?v=1");
    setEnabled(false);
    vi.advanceTimersByTime(RESUME_DEBOUNCE_MS);

    expect(saved).toStrictEqual([]);
  });

  it("flushes the pending page when the window closes", () => {
    vi.useFakeTimers();
    const { saved, store } = createStore();
    const window = createWindowSeam("https://music.youtube.com/");
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    window.navigate("https://music.youtube.com/playlist?list=PL1");
    window.close();

    expect(saved).toStrictEqual([
      "https://music.youtube.com/playlist?list=PL1",
    ]);
  });

  it("flushes a pending page on shutdown", () => {
    vi.useFakeTimers();
    const { saved, store } = createStore();
    const window = createWindowSeam("https://music.youtube.com/");
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    window.navigate("https://music.youtube.com/watch?v=1");
    binder.flush();

    expect(saved).toStrictEqual(["https://music.youtube.com/watch?v=1"]);
  });

  it("captures the open page immediately when the option turns on", () => {
    const { saved, setEnabled, store } = createStore({ enabled: false });
    const window = createWindowSeam(
      "https://music.youtube.com/playlist?list=PL1"
    );
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    setEnabled(true);
    binder.capture(window.seam);

    expect(saved).toStrictEqual([
      "https://music.youtube.com/playlist?list=PL1",
    ]);
  });

  it("capture writes nothing when the option is off or the page is disallowed", () => {
    const { saved, store } = createStore({ enabled: false });
    const window = createWindowSeam("https://music.youtube.com/");
    const binder = createPageResumeBinder(store, isMusicPage);
    binder.bind(window.seam);

    binder.capture(window.seam);

    expect(saved).toStrictEqual([]);

    const allowedStore = createStore();
    const disallowedWindow = createWindowSeam(
      "https://accounts.google.com/signin"
    );
    const other = createPageResumeBinder(allowedStore.store, isMusicPage);
    other.bind(disallowedWindow.seam);
    other.capture(disallowedWindow.seam);

    expect(allowedStore.saved).toStrictEqual([]);
  });
});
