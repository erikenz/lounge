/**
 * The pattern list this plugin blocks, and the one config switch that extends it.
 *
 * Deliberately conservative: ads and trackers on the YouTube/Google ad hosts,
 * never anything on the media path. `*.googlevideo.com` and `/videoplayback` are
 * absent on purpose — a pattern that catches a media request would break
 * playback, which is a far worse failure than an unblocked ad.
 *
 * Patterns are Electron URL patterns (the only wildcard is `*`). The plugin
 * declares them; the app owns the `session.webRequest` filter that applies them.
 */
import type { PluginContext } from "@lounge/plugin-kit";

/** Config path of the telemetry switch. */
export const TELEMETRY_PATH = "telemetry";

/**
 * Blocked by default: YouTube's ad endpoints plus the two Google ad networks.
 *
 * `pagead` is the ad slot request, `ptracking` the ad play/pause beacon,
 * `api/stats/ads` the ad impression/click stats, `play.google.com/log` the
 * Google-wide client log, and the three ad-network hosts the creatives.
 */
export const AD_PATTERNS: readonly string[] = [
  "*://*.youtube.com/pagead/*",
  "*://*.youtube.com/ptracking*",
  "*://*.youtube.com/api/stats/ads*",
  "*://play.google.com/log*",
  "*://*.doubleclick.net/*",
  "*://*.googlesyndication.com/*",
  "*://*.googleadservices.com/*",
];

/**
 * Opt-in, and NOT an ad: YouTube's own event logging.
 *
 * Off by default because it is telemetry rather than advertising, and because
 * the events share a host with playback traffic, so it is the one pattern here
 * most likely to have a side effect someone did not ask for.
 */
export const TELEMETRY_PATTERN = "*://*.youtube.com/youtubei/v1/log_event*";

/** The configured telemetry switch; anything but `true` is off. */
export const readTelemetry = (ctx: PluginContext): boolean =>
  ctx.get<unknown>(TELEMETRY_PATH) === true;

/** The patterns to block for one switch position. */
export const blockedPatterns = (telemetry: boolean): readonly string[] =>
  telemetry ? [...AD_PATTERNS, TELEMETRY_PATTERN] : [...AD_PATTERNS];
