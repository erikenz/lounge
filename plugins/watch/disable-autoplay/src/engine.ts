// oxlint-disable consistent-function-scoping -- every helper below must stay
// nested inside `installDisableAutoplay`: the function is serialised with
// `Function.prototype.toString` and run in the page, where a module-scope helper
// would not exist.
/**
 * The page-world autoplay guard, as one self-contained function.
 *
 * Two behaviours, both configurable (ported from Watchdeck's plugin):
 * 1. the site's own autoplay toggle is forced off by clicking it until
 *    `aria-checked` says false (the player API's `setAutonavState()` is a no-op);
 * 2. a video that starts *by itself* is paused: the guard is armed on install
 *    and on each navigation, pauses the next playback, and disarms itself so a
 *    later deliberate play is never touched.
 *
 * A click, an Enter/Space press, or one of the app's own transport commands
 * (`lounge-player-command`, dispatched by the preload's media-session bridge)
 * marks the next navigation as user-driven and is left alone.
 */
import type { YoutubeSelectors } from "@lounge/core";

export interface DisableAutoplayEngineConfig {
  readonly applyOnce: boolean;
  readonly blockOnLoad: boolean;
  readonly blockOnNavigation: boolean;
  readonly enforceAutonav: boolean;
}

export const installDisableAutoplay = (
  config: DisableAutoplayEngineConfig,
  selectors: YoutubeSelectors
): void => {
  interface PageWindow extends Window {
    __loungeDisableAutoplayTeardown?: () => void;
  }

  const page = window as PageWindow;

  const ARM_TIMEOUT_MS = 10_000;
  const AUTONAV_ATTEMPTS = 5;
  const AUTONAV_SETTLE_MS = 250;
  const LINK_SELECTOR = selectors.watch.autoplayLinkSelector;
  const AUTONAV_TOGGLE_SELECTOR = selectors.watch.autonavToggleSelector;

  let applied = false;
  let armed = false;
  let armTimeout: ReturnType<typeof setTimeout> | undefined;
  let userDriven = false;

  const getVideo = (): HTMLVideoElement | null =>
    document.querySelector<HTMLVideoElement>(selectors.media.video);
  const getAutonavToggle = (): HTMLElement | null =>
    document.querySelector<HTMLElement>(AUTONAV_TOGGLE_SELECTOR);

  const pauseNow = (): void => {
    const video = getVideo();
    if (video !== null && !video.paused) {
      video.pause();
    }
  };

  const disarm = (): void => {
    if (!armed) {
      return;
    }
    armed = false;
    clearTimeout(armTimeout);
    armTimeout = undefined;
    document.removeEventListener("play", onPlay, true);
  };

  const onPlay = (): void => {
    pauseNow();
    if (config.applyOnce) {
      applied = true;
    }
  };

  const arm = (): void => {
    if (config.applyOnce && applied) {
      return;
    }
    disarm();
    armed = true;
    document.addEventListener("play", onPlay, { capture: true, once: true });
    pauseNow();
    armTimeout = setTimeout(disarm, ARM_TIMEOUT_MS);
  };

  const isAutonavOn = (toggle: Element): boolean =>
    (toggle.getAttribute("aria-checked") ??
      toggle.querySelector("[aria-checked]")?.getAttribute("aria-checked")) ===
    "true";

  const settle = async (): Promise<void> => {
    // oxlint-disable-next-line promise/avoid-new -- waiting between toggle clicks is a timer, not a library promise.
    await new Promise((resolve) => {
      setTimeout(resolve, AUTONAV_SETTLE_MS);
    });
  };

  const enforceAutonavOff = async (): Promise<void> => {
    for (let attempt = 0; attempt < AUTONAV_ATTEMPTS; attempt += 1) {
      const toggle = getAutonavToggle();
      if (toggle === null || !isAutonavOn(toggle)) {
        return;
      }
      toggle.click();
      // Waiting between clicks lets the site repaint the toggle before the
      // next attempt reads it back; the cap keeps this finite.
      // oxlint-disable-next-line no-await-in-loop
      await settle();
    }
  };

  const onNavigated = (): void => {
    if (userDriven) {
      userDriven = false;
    } else if (config.blockOnNavigation) {
      arm();
    }
    if (config.enforceAutonav) {
      void enforceAutonavOff();
    }
  };

  const onUserClick = (event: Event): void => {
    if (
      event.target instanceof Element &&
      event.target.closest(LINK_SELECTOR) !== null
    ) {
      userDriven = true;
    }
  };

  const onUserKey = (event: KeyboardEvent): void => {
    if (event.key === "Enter" || event.key === " ") {
      userDriven = true;
    }
  };

  const commandActionOf = (event: Event): string | undefined => {
    if (!(event instanceof CustomEvent)) {
      return undefined;
    }
    const detail: unknown = event.detail;
    if (
      typeof detail !== "object" ||
      detail === null ||
      !("action" in detail) ||
      typeof detail.action !== "string"
    ) {
      return undefined;
    }
    return detail.action;
  };

  const onAppCommand = (event: Event): void => {
    const action = commandActionOf(event);
    if (action === "play" || action === "pause") {
      disarm();
    }
    if (
      action === "play" ||
      action === "pause" ||
      action === "next" ||
      action === "previous"
    ) {
      userDriven = true;
    }
  };

  document.addEventListener(selectors.events.navigateFinish, onNavigated);
  window.addEventListener("popstate", onNavigated);
  document.addEventListener("click", onUserClick, true);
  document.addEventListener("keydown", onUserKey, true);
  document.addEventListener("lounge-player-command", onAppCommand);

  if (config.blockOnLoad) {
    arm();
  }
  if (config.enforceAutonav) {
    void enforceAutonavOff();
  }

  page.__loungeDisableAutoplayTeardown = () => {
    disarm();
    clearTimeout(armTimeout);
    document.removeEventListener(selectors.events.navigateFinish, onNavigated);
    window.removeEventListener("popstate", onNavigated);
    document.removeEventListener("click", onUserClick, true);
    document.removeEventListener("keydown", onUserKey, true);
    document.removeEventListener("lounge-player-command", onAppCommand);
    page.__loungeDisableAutoplayTeardown = undefined;
  };
};
