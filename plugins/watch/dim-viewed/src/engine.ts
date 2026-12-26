// oxlint-disable consistent-function-scoping -- every helper below must stay
// nested inside `installDimViewed`: the function is serialised with
// `Function.prototype.toString` and run in the page, where a module-scope helper
// would not exist.
/**
 * The page-world dimming engine, as one self-contained function.
 *
 * Ported from Watchdeck's `dim-viewed`: fades cards whose video the site marks
 * watched (its own "Watched" badge, or a progress bar at the watched threshold),
 * leaving cards in the continue-watching band alone. The threshold rule is the
 * shared watched/in-progress classifier's watched arm, with the defaults of the
 * Watch Later list baked in until that plugin exists.
 *
 * A MutationObserver re-scans the feed when the site re-renders it, coalesced to
 * one frame; toggling a class to its own state is not a DOM mutation, so the
 * plugin's own writes cannot feed the observer.
 */
export interface DimViewedEngineConfig {
  readonly opacity: number;
}

export const installDimViewed = (config: DimViewedEngineConfig): void => {
  interface PageWindow extends Window {
    __loungeDimViewedTeardown?: () => void;
  }

  const page = window as PageWindow;

  const VIEWED_CLASS = "lounge-dv-viewed";
  const STYLE_ID = "lounge-dv-style";
  const OPACITY_VARIABLE = "--lounge-dv-opacity";
  const CARD_SELECTOR = [
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-playlist-video-renderer",
    "ytd-playlist-panel-video-renderer",
    "yt-lockup-view-model",
  ].join(", ");
  const WATCHED_BADGE_SELECTOR =
    "ytd-thumbnail-overlay-playback-status-renderer";
  const DURATION_SELECTOR = [
    "ytd-thumbnail-overlay-time-status-renderer",
    "yt-thumbnail-badge-view-model",
    ".ytThumbnailBottomOverlayViewModelBadgeContainer",
  ].join(", ");
  const VIEWED_STYLE = `.${VIEWED_CLASS} {
  opacity: var(--${OPACITY_VARIABLE}, 0.45);
  transition: opacity 120ms ease;
}`;

  interface Thresholds {
    readonly inProgress: {
      readonly max: { readonly minutes?: number; readonly percent?: number };
      readonly min: { readonly minutes?: number; readonly percent?: number };
    };
    readonly watched: { readonly minutes?: number; readonly percent?: number };
  }

  // Defaults from Watchdeck (and the Watch Later list) for the threshold rule.
  const THRESHOLDS: Thresholds = {
    inProgress: { max: { percent: 90 }, min: { minutes: 2, percent: 5 } },
    watched: { percent: 90 },
  };

  const secondsFromText = (text: string | undefined): number | undefined => {
    if (text === undefined || text === "") {
      return undefined;
    }
    const parts = text.split(":").map((part) => Math.trunc(Number(part)));
    if (parts.some((part) => !Number.isFinite(part))) {
      return undefined;
    }
    return parts.reduce((total, part) => total * 60 + part, 0);
  };

  const classifyProgress = (
    progress: {
      readonly durationSeconds?: number | null;
      readonly ratio: number;
    },
    thresholds: Thresholds
  ): "watched" | "in-progress" | "unwatched" => {
    const duration = progress.durationSeconds ?? 0;
    const { ratio } = progress;
    const watchedSeconds = ratio * duration;
    const ratioOf = (value?: number): number | undefined =>
      value === undefined ? undefined : value / 100;
    const minutes = (value?: number): number | undefined =>
      value === undefined ? undefined : value * 60;

    const watchedPercent = ratioOf(thresholds.watched.percent);
    const watchedMinutes = minutes(thresholds.watched.minutes);
    const maxRemaining = minutes(thresholds.inProgress.max.minutes);
    const remainingSeconds =
      duration > 0 ? duration - watchedSeconds : undefined;

    if (
      (watchedPercent !== undefined && ratio >= watchedPercent) ||
      (watchedMinutes !== undefined && watchedSeconds >= watchedMinutes) ||
      (maxRemaining !== undefined &&
        remainingSeconds !== undefined &&
        remainingSeconds <= maxRemaining)
    ) {
      return "watched";
    }

    const { min } = thresholds.inProgress;
    const minPercent = ratioOf(min.percent);
    const minMinutes = minutes(min.minutes);
    const ceiling = Math.max(
      ratioOf(thresholds.inProgress.max.percent) ?? 1,
      watchedPercent ?? 1
    );
    const started =
      (minPercent !== undefined && ratio >= minPercent) ||
      (minMinutes !== undefined && watchedSeconds >= minMinutes);
    return started && ratio < ceiling ? "in-progress" : "unwatched";
  };

  const hasWatchedBadge = (card: Element): boolean =>
    card.querySelector(WATCHED_BADGE_SELECTOR) !== null;

  const viewedPercent = (card: Element): number | undefined => {
    const candidates = card.querySelectorAll<HTMLElement>(
      [
        "[class*='WatchedProgressBarSegment']",
        "[class*='ResumePlaybackProgress']",
        "#progress",
      ].join(", ")
    );
    let percent: number | undefined;
    for (const candidate of candidates) {
      // The site writes a CSS percentage ("10%"); the leading number is the percent.
      // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat reads the numeric prefix of "10%".
      const parsed = Number.parseFloat(candidate.style.width);
      if (Number.isFinite(parsed)) {
        percent = parsed;
      }
    }
    return percent;
  };

  const durationOf = (card: Element): number | undefined => {
    let seconds: number | undefined;
    for (const candidate of card.querySelectorAll(DURATION_SELECTOR)) {
      const parsed = secondsFromText(candidate.textContent?.trim());
      if (parsed !== undefined) {
        seconds = parsed;
      }
    }
    return seconds;
  };

  const isViewed = (card: Element): boolean => {
    if (hasWatchedBadge(card)) {
      return true;
    }
    const percent = viewedPercent(card);
    if (percent === undefined) {
      return false;
    }
    return (
      classifyProgress(
        { durationSeconds: durationOf(card), ratio: percent / 100 },
        THRESHOLDS
      ) === "watched"
    );
  };

  const applyDims = (): void => {
    for (const card of document.querySelectorAll(CARD_SELECTOR)) {
      card.classList.toggle(VIEWED_CLASS, isViewed(card));
    }
  };

  let scanQueued = false;
  let frameId: number | undefined;
  const queueScan = (): void => {
    if (scanQueued) {
      return;
    }
    scanQueued = true;
    frameId = requestAnimationFrame(() => {
      scanQueued = false;
      frameId = undefined;
      applyDims();
    });
  };

  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = VIEWED_STYLE;
  (document.head ?? document.documentElement).append(style);
  document.documentElement.style.setProperty(
    OPACITY_VARIABLE,
    String(config.opacity)
  );
  applyDims();

  const observer = new MutationObserver(() => {
    queueScan();
  });
  observer.observe(document.body ?? document.documentElement, {
    childList: true,
    subtree: true,
  });

  page.__loungeDimViewedTeardown = () => {
    observer.disconnect();
    if (frameId !== undefined) {
      cancelAnimationFrame(frameId);
      frameId = undefined;
    }
    scanQueued = false;
    document.documentElement.style.removeProperty(OPACITY_VARIABLE);
    style.remove();
    for (const card of document.querySelectorAll(`.${VIEWED_CLASS}`)) {
      card.classList.remove(VIEWED_CLASS);
    }
    page.__loungeDimViewedTeardown = undefined;
  };
};
