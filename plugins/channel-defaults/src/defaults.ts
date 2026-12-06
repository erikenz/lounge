/**
 * Per-channel volume defaults.
 *
 * Two config slices, both plugin-scoped: `defaults` maps `track.author` to a 0..1
 * level, `channels` remembers the authors that were actually played so the panel
 * can list them. Reads are defensive because the config file is user-editable.
 */
import type { PluginContext } from "@lounge/plugin-kit";

export const DEFAULTS_PATH = "defaults";
export const CHANNELS_PATH = "channels";
/** Authors remembered for the panel, newest last. */
export const MAX_CHANNELS = 50;
/** A smaller difference is not worth a store write. */
export const VOLUME_EPSILON = 0.001;

export const clampLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

export const readVolume = (ctx: PluginContext): number =>
  clampLevel(ctx.stateStore.get().playback.volume);

/** Writes one level through the store's writer seam; returns what was applied. */
export const writeVolume = (ctx: PluginContext, value: number): number => {
  const volume = clampLevel(value);
  const { playback } = ctx.stateStore.get();
  ctx.stateStore.update({ playback: { ...playback, volume } });
  return volume;
};

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** The stored map, normalised to finite 0..1 levels. */
export const readDefaults = (
  ctx: PluginContext
): Readonly<Record<string, number>> => {
  const stored = ctx.get<unknown>(DEFAULTS_PATH);
  const defaults: Record<string, number> = {};
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    return defaults;
  }
  for (const [author, value] of Object.entries(stored)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      defaults[author] = clampLevel(value);
    }
  }
  return defaults;
};

/**
 * One channel's default, or `undefined`.
 *
 * `Object.hasOwn` keeps inherited members (`constructor`, `toString`) out of the
 * lookup, so a channel literally named like one of them cannot become a level.
 */
export const defaultFor = (
  defaults: Readonly<Record<string, number>>,
  author: string
): number | undefined =>
  Object.hasOwn(defaults, author) ? defaults[author] : undefined;

/** Validates and stores one default; returns the whole map that was written. */
export const setChannelDefault = (
  ctx: PluginContext,
  author: string,
  volume: number
): Readonly<Record<string, number>> => {
  const next = { ...readDefaults(ctx), [author]: clampLevel(volume) };
  ctx.set(DEFAULTS_PATH, next);
  return next;
};

/** Authors that have been played, in the order they were first seen. */
export const readChannels = (ctx: PluginContext): readonly string[] => {
  const stored = ctx.get<unknown>(CHANNELS_PATH);
  return isStringArray(stored) ? [...stored] : [];
};

/** Adds one author once, capping the list at {@link MAX_CHANNELS}. */
export const rememberChannel = (
  ctx: PluginContext,
  author: string
): readonly string[] => {
  const channels = readChannels(ctx);
  if (channels.includes(author)) {
    return channels;
  }
  const next = [...channels, author].slice(-MAX_CHANNELS);
  ctx.set(CHANNELS_PATH, next);
  return next;
};

/**
 * Applies one channel's default through the store writer.
 *
 * Returns whether a write happened: no default, or a level already in place
 * within {@link VOLUME_EPSILON}, is a no-op so the app never re-forwards a value
 * that is already on the video element.
 */
export const applyChannelDefault = (
  ctx: PluginContext,
  author: string
): boolean => {
  const level = defaultFor(readDefaults(ctx), author);
  if (level === undefined) {
    return false;
  }
  if (Math.abs(level - readVolume(ctx)) <= VOLUME_EPSILON) {
    return false;
  }
  writeVolume(ctx, level);
  return true;
};
