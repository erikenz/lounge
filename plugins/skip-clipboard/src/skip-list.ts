/**
 * The local skip list, kept in this plugin's own config namespace.
 *
 * It is a plain list of video ids: nothing is shared with the app or with other
 * plugins, and every read and write goes through `ctx.get` / `ctx.set`.
 */
import type { Track } from "@lounge/core";
import type { PluginContext } from "@lounge/plugin-kit";

export const SKIPPED_PATH = "skipped";
/** Ids kept, newest last; older entries fall off the front. */
export const SKIP_LIST_CAPACITY = 200;

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** The stored list, defensively normalised: anything else counts as empty. */
export const readSkipList = (ctx: PluginContext): readonly string[] => {
  const stored = ctx.get<unknown>(SKIPPED_PATH);
  return isStringArray(stored) ? [...stored] : [];
};

/** Appends one id (deduping) and caps the list at {@link SKIP_LIST_CAPACITY}. */
export const recordSkip = (
  ctx: PluginContext,
  videoId: string
): readonly string[] => {
  const kept = readSkipList(ctx).filter((entry) => entry !== videoId);
  const next = [...kept, videoId].slice(-SKIP_LIST_CAPACITY);
  ctx.set(SKIPPED_PATH, next);
  return next;
};

/** Removes one id; the list is rewritten even when it was already absent. */
export const clearSkip = (
  ctx: PluginContext,
  videoId: string
): readonly string[] => {
  const next = readSkipList(ctx).filter((entry) => entry !== videoId);
  ctx.set(SKIPPED_PATH, next);
  return next;
};

export const isSkipped = (ctx: PluginContext, videoId: string): boolean =>
  readSkipList(ctx).includes(videoId);

/** `title — author`, exactly what the panel puts on the clipboard. */
export const formatSkipLabel = (track: Track | null): string =>
  track === null ? "" : `${track.title} — ${track.author}`;
