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

/** Whether a track change is allowed to produce a toast. */
export const readEnabled = (ctx: PluginContext): boolean =>
  ctx.get<boolean>(ENABLED_PATH) ?? true;

/** Whether the channel goes into the body. */
export const readShowAuthor = (ctx: PluginContext): boolean =>
  ctx.get<boolean>(SHOW_AUTHOR_PATH) ?? true;

/**
 * The toast body: the channel, or an empty string when the user turned it off.
 *
 * The title carries the track, so the body's only job is the second line — and a
 * body-less notification is a legitimate toast, not a broken one.
 */
export const toastBody = (track: Track, showAuthor: boolean): string =>
  showAuthor ? track.author : "";
