import type { PluginContext } from "@lounge/plugin-kit";

/** One blocked track: the id and the labels the list editor shows. */
export interface BlockedTrack {
  readonly author: string;
  readonly title: string;
  readonly videoId: string;
}

/** The most entries the local blocklist keeps. */
export const MAX_BLOCKED = 2000;

export const BLOCKED_PATH = "blocked";
export const HIDE_IN_LISTS_PATH = "hideInLists";

/** The stored list, normalised: junk entries are dropped, duplicates collapse. */
export const readBlocked = (ctx: PluginContext): readonly BlockedTrack[] => {
  const stored = ctx.get(BLOCKED_PATH);
  if (!Array.isArray(stored)) {
    return [];
  }
  const seen = new Set<string>();
  const list: BlockedTrack[] = [];
  for (const entry of stored) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as {
      readonly author?: unknown;
      readonly title?: unknown;
      readonly videoId?: unknown;
    };
    if (
      typeof record.videoId !== "string" ||
      record.videoId === "" ||
      seen.has(record.videoId)
    ) {
      continue;
    }
    seen.add(record.videoId);
    list.push({
      author: typeof record.author === "string" ? record.author : "",
      title: typeof record.title === "string" ? record.title : "",
      videoId: record.videoId,
    });
    if (list.length >= MAX_BLOCKED) {
      break;
    }
  }
  return list;
};

export const isBlocked = (
  list: readonly BlockedTrack[],
  videoId: string
): boolean => list.some((entry) => entry.videoId === videoId);

export const addBlocked = (
  list: readonly BlockedTrack[],
  track: BlockedTrack
): readonly BlockedTrack[] => {
  if (track.videoId === "" || isBlocked(list, track.videoId)) {
    return list;
  }
  return [track, ...list].slice(0, MAX_BLOCKED);
};

export const removeBlocked = (
  list: readonly BlockedTrack[],
  videoId: string
): readonly BlockedTrack[] => list.filter((entry) => entry.videoId !== videoId);

export const readHideInLists = (ctx: PluginContext): boolean =>
  ctx.get(HIDE_IN_LISTS_PATH) !== false;
