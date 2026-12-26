/**
 * Thresholds and the watched/in-progress classifier used by Watch Later.
 *
 * The same numbers and rule the Watchdeck app shipped as defaults and the
 * dim-viewed plugin applies in the page: watched at 90%; continue watching
 * from 5% or 2 minutes and below the watched threshold. Kept here as one pure
 * module so the DB and tests share it; a future app-level thresholds setting
 * plugs in here.
 */

export interface WatchThresholds {
  readonly watched: { readonly minutes?: number; readonly percent?: number };
  readonly inProgress: {
    readonly min: { readonly minutes?: number; readonly percent?: number };
    readonly max: { readonly minutes?: number; readonly percent?: number };
  };
}

export const DEFAULT_THRESHOLDS: WatchThresholds = {
  inProgress: { max: { percent: 90 }, min: { minutes: 2, percent: 5 } },
  watched: { percent: 90 },
};

const ratioOf = (value?: number): number | undefined =>
  value === undefined ? undefined : value / 100;
const minutes = (value?: number): number | undefined =>
  value === undefined ? undefined : value * 60;

export const classifyProgress = (
  progress: {
    readonly durationSeconds?: number | null;
    readonly ratio: number;
  },
  thresholds: WatchThresholds = DEFAULT_THRESHOLDS
): "watched" | "in-progress" | "unwatched" => {
  const duration = progress.durationSeconds ?? 0;
  const { ratio } = progress;
  const watchedSeconds = ratio * duration;

  const watchedPercent = ratioOf(thresholds.watched.percent);
  const watchedMinutes = minutes(thresholds.watched.minutes);
  const maxRemaining = minutes(thresholds.inProgress.max.minutes);
  const remainingSeconds = duration > 0 ? duration - watchedSeconds : undefined;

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
