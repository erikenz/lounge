/**
 * The plugin's own overlay document: five preset buttons.
 *
 * Each button sends one `plugin-command` through the shared preload bridge; main
 * validates the rate and applies it through the app's playback seam. The panel
 * shows the rate it last asked for, not a confirmed state — the seam is
 * fire-and-forget, so claiming to know what the element did would be a lie.
 */
import { LOUNGE_UI_STYLES } from "@lounge/ui/styles";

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
      `<button class="lounge-ui-button lounge-ui-button--default" data-rate="${rate}"${available ? "" : " disabled"}>${formatRate(rate)}</button>`
  ).join("\n");

export const renderSpeedPanelHtml = (options: SpeedPanelOptions): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Playback speed</title>",
    "<style>",
    LOUNGE_UI_STYLES,
    "html,body{margin:0;height:100%;overflow:hidden;background:transparent;user-select:none}",
    ".panel{justify-content:center;padding:0 14px}",
    ".buttons{display:flex;gap:6px}",
    ".buttons button{flex:1;padding-inline:0}",
    "</style>",
    "</head>",
    '<body class="lounge-ui-scope">',
    '<div class="lounge-ui-panel lounge-ui-panel--fill panel">',
    '<div class="buttons">',
    buttons(options.playbackAvailable),
    "</div>",
    `<div class="lounge-ui-hint" id="status">${statusText(options)}</div>`,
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
