/**
 * The plugin's own overlay document: how much is being blocked, and how.
 *
 * Nothing here queries the app: the count is the length of the static list the
 * component declared, plus the telemetry switch. Live block counts live in the
 * app (`session.webRequest`), which this panel cannot reach and does not pretend
 * to — it points at the app log instead.
 */

export interface AdblockerPanelOptions {
  /** Patterns declared right now, telemetry included when it is on. */
  readonly count: number;
  /** Whether the host has a request-blocking seam (`ctx.requests`). */
  readonly requestsAvailable: boolean;
  /** Whether the opt-in telemetry pattern is part of the list. */
  readonly telemetry: boolean;
}

const statusText = (options: AdblockerPanelOptions): string => {
  if (!options.requestsAvailable) {
    return "This host has no request filter: nothing is blocked.";
  }
  return options.telemetry
    ? "Ads and YouTube telemetry are blocked."
    : "Ads and trackers are blocked.";
};

export const renderAdblockerPanelHtml = (
  options: AdblockerPanelOptions
): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Ad blocker</title>",
    "<style>",
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;",
    "justify-content:center;height:100%;padding:0 14px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    ".count{font-size:22px;font-weight:600;font-variant-numeric:tabular-nums;",
    "color:#9fe8c4}",
    ".label{color:#9a9aa8}",
    ".hint{color:#7c7c8a;font-size:11px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    `<div class="count">${options.count}</div>`,
    '<div class="label">request pattern(s) blocked</div>',
    `<div class="hint" id="status">${statusText(options)}</div>`,
    '<div class="hint">Blocked-count details appear in the app log.</div>',
    "</div>",
    "</body>",
    "</html>",
  ].join("\n");
