/**
 * The plugin's own overlay document: five preset buttons.
 *
 * Each button sends one `plugin-command` through the shared preload bridge; main
 * validates the rate and applies it through the app's playback seam. The panel
 * shows the rate it last asked for, not a confirmed state — the seam is
 * fire-and-forget, so claiming to know what the element did would be a lie.
 */
import { formatRate, PRESET_RATES } from "./speed";

export interface SpeedPanelOptions {
  /** The rate this plugin last applied, if any. */
  readonly applied: number | undefined;
  /** The configured default, applied on each track start. */
  readonly defaultRate: number;
  /** Whether the host has a playback seam (`ctx.playback`). */
  readonly playbackAvailable: boolean;
}

const statusText = (options: SpeedPanelOptions): string => {
  if (!options.playbackAvailable) {
    return "This host has no playback seam: no speed can be set.";
  }
  return `Each track starts at ${formatRate(options.defaultRate)}.`;
};

const buttons = (available: boolean): string =>
  PRESET_RATES.map(
    (rate) =>
      `<button data-rate="${rate}"${available ? "" : " disabled"}>${formatRate(rate)}</button>`
  ).join("\n");

export const renderSpeedPanelHtml = (options: SpeedPanelOptions): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Playback speed</title>",
    "<style>",
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;",
    "justify-content:center;height:100%;padding:0 14px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    ".buttons{display:flex;gap:6px}",
    "button{flex:1;font:inherit;font-weight:600;color:#12121a;background:#9fe8c4;",
    "border:0;border-radius:8px;padding:7px 0;cursor:pointer}",
    "button:disabled{background:#3a3a46;color:#7c7c8a;cursor:default}",
    ".hint{color:#7c7c8a;font-size:11px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    '<div class="buttons">',
    buttons(options.playbackAvailable),
    "</div>",
    `<div class="hint" id="status">${statusText(options)}</div>`,
    "</div>",
    "<script>",
    'const status=document.getElementById("status");',
    "const send=(rate)=>{",
    "  const api=window.lounge;",
    "  if(!api){status.textContent='Bridge unavailable.';return;}",
    '  api.invoke("plugin-command",{pluginId:"playback-speed",action:"set-speed",value:rate})',
    "    .then(()=>{status.textContent='Requested '+rate+'x.';},",
    "      ()=>{status.textContent='The app rejected that speed.';});",
    "};",
    'document.querySelectorAll("button[data-rate]").forEach((button)=>{',
    '  button.addEventListener("click",()=>{',
    "    send(Number(button.dataset.rate));",
    "  });",
    "});",
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
