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
 * Google Tag Manager, blocked by default and NOT gated behind the telemetry
 * switch: it is an external ad/analytics tag container off the playback host,
 * so blocking it carries zero playback risk, while leaving it on costs startup
 * main-thread time executing a tag loader nothing here asked for.
 */
export const GTM_PATTERN = "*://www.googletagmanager.com/*";

/**
 * Blocked by default: YouTube's ad endpoints, the two Google ad networks, and
 * Google Tag Manager.
 *
 * `pagead` is the ad slot request, `ptracking` the ad play/pause beacon,
 * `api/stats/ads` the ad impression/click stats, `play.google.com/log` the
 * Google-wide client log, the three ad-network hosts the creatives, and
 * `googletagmanager.com` the external tag container.
 */
export const AD_PATTERNS: readonly string[] = [
  "*://*.youtube.com/pagead/*",
  "*://*.youtube.com/ptracking*",
  "*://*.youtube.com/api/stats/ads*",
  "*://play.google.com/log*",
  "*://*.doubleclick.net/*",
  "*://*.googlesyndication.com/*",
  "*://*.googleadservices.com/*",
  GTM_PATTERN,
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
  ctx.get(TELEMETRY_PATH) === true;

/** The patterns to block for one switch position. */
export const blockedPatterns = (telemetry: boolean): readonly string[] =>
  telemetry ? [...AD_PATTERNS, TELEMETRY_PATTERN] : [...AD_PATTERNS];
