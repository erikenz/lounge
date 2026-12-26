/**
 * Shared domain types for the Watch Later plugin: plain JSON shapes that cross
 * the page bridge, the DB and the tests.
 */

export interface WatchLaterAccount {
  /** Stable id: the channel handle when the session gives one, else `account-<index>`. */
  id: string;
  name: string;
  handle?: string;
  photoUrl?: string;
  /**
   * The `X-Goog-Authuser` index this account answers to. It is not the position
   * in any list the API returns — the two differ, which is why the index is probed.
   */
  index: number;
  /** Subscriber/membership line, the only thing that tells two "Erik Enz" apart. */
  byline?: string;
  isSelected: boolean;
  lastSeenAt?: string;
}

export type WatchLaterBucket = "watched" | "in-progress" | "unwatched";

export interface WatchLaterEntry {
  videoId: string;
  title: string;
  channelTitle?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
  setVideoId?: string;
  position?: number;
  savedAt?: string;
  /** 0-100, from YouTube's own resume indicator. */
  ytPercentWatched?: number;
  /** Seconds, merged from the local high-water mark and YouTube's percentage. */
  watchedSeconds: number;
  /** 0-1, the merged ratio the buckets are computed from. */
  ratio: number;
  bucket: WatchLaterBucket;
  progressSource: "none" | "local" | "youtube" | "both";
  isLive: boolean;
}

export interface WatchLaterQuery {
  accountId?: string;
  search?: string;
  bucket?: WatchLaterBucket;
  limit?: number;
  offset?: number;
}

export interface WatchLaterState {
  accounts: WatchLaterAccount[];
  activeAccountId: string | null;
  syncing: boolean;
  lastSync?: {
    startedAt: string;
    finishedAt?: string;
    pages: number;
    items: number;
    status: string;
    error?: string;
  };
  totalEntries: number;
  /** Why the walk that is running now was started. */
  syncReason?: string;
  /** What the site says the list holds, from the running walk's first page. */
  expectedTotal?: number;
  /** Set when the app has no usable session cookies or the page is signed out. */
  needsAuth: boolean;
}

export type WatchLaterMutationResult =
  | { ok: true; inWatchLater: boolean }
  | { ok: false; error: string };

export interface WatchLaterSyncProgress {
  pages: number;
  items: number;
  totalItems?: number;
}

export interface WatchLaterProgressReport {
  videoId: string;
  positionSeconds: number;
  durationSeconds: number;
  ended?: boolean;
}
