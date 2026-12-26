/**
 * The plugin's two settings and the body it puts in a toast.
 *
 * Reads are defensive (`?? true`) because the config file is user-editable and a
 * half-written document must not turn notifications off silently.
 */
import type { Track } from "@lounge/core";
import type { PluginContext } from "@lounge/plugin-kit";

export const ENABLED_PATH = "enabled";
export const SHOW_AUTHOR_PATH = "showAuthor";

/** A stored switch, on unless the user stored an explicit `false`. */
const readSwitch = (ctx: PluginContext, path: string): boolean => {
  const stored = ctx.get(path);
  return typeof stored === "boolean" ? stored : true;
};

/** Whether a track change is allowed to produce a toast. */
export const readEnabled = (ctx: PluginContext): boolean =>
  readSwitch(ctx, ENABLED_PATH);

/** Whether the channel goes into the body. */
export const readShowAuthor = (ctx: PluginContext): boolean =>
  readSwitch(ctx, SHOW_AUTHOR_PATH);

/**
 * The toast body: the channel, or an empty string when the user turned it off.
 *
 * The title carries the track, so the body's only job is the second line — and a
 * body-less notification is a legitimate toast, not a broken one.
 */
export const toastBody = (track: Track, showAuthor: boolean): string =>
  showAuthor ? track.author : "";
