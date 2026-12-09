# Ad blocker

Blocks a short, conservative list of ad and tracker request patterns — and never a media request.

## What it does

- **Component (main process).** Declares its patterns through `ctx.requests` (the app's `session.webRequest` filter) and releases exactly those on disable.
- **Overlay (one window, 280x130).** How many patterns are declared, whether telemetry is included, and whether the host has a request filter at all. Live block counts are in the app log, not here.
- **No inference.** The list is static data in this package; nothing is read from the page, so no pattern can drift onto the media path.

## Patterns

Blocked by default:

| Pattern                            | What it is                |
| ---------------------------------- | ------------------------- |
| `*://*.youtube.com/pagead/*`       | Ad slot request           |
| `*://*.youtube.com/ptracking*`     | Ad play/pause beacon      |
| `*://*.youtube.com/api/stats/ads*` | Ad impression/click stats |
| `*://play.google.com/log*`         | Google-wide client log    |
| `*://*.doubleclick.net/*`          | Ad network                |
| `*://*.googlesyndication.com/*`    | Ad network                |
| `*://*.googleadservices.com/*`     | Ad network                |

`*.googlevideo.com` and `/videoplayback` are absent on purpose: a pattern that matched a media request would break playback, which is a far worse failure than an unblocked ad.

## Config

| Key         | Type    | Default | Meaning                                               |
| ----------- | ------- | ------- | ----------------------------------------------------- |
| `telemetry` | boolean | `false` | Also block `*://*.youtube.com/youtubei/v1/log_event*` |

The telemetry pattern is **not an ad**: it is YouTube's own event logging, off by default because it shares a host with playback traffic.

## Optional seam

`ctx.requests` is app-provided and may be absent. Without it the component blocks nothing, logs one warning, and the panel says so.

## Tests

`pnpm -F @lounge/plugin-adblocker test` covers the pattern list (including the "never media" assertion), the telemetry gating, the schema and settings descriptor, declare/release on the fake seam, the no-seam path, a hand-edited config value, and the panel HTML.
