/**
 * The plugin's own overlay document: one button.
 *
 * The button sends one `plugin-command` through the shared preload bridge and
 * reports what the bridge said. It deliberately does not claim the video IS in
 * picture-in-picture: the app cannot observe that, and the page can refuse the
 * request outright — the panel says both, rather than showing a state it does not
 * have.
 */
import { LOUNGE_UI_STYLES } from "@lounge/ui/styles";

export interface PipPanelOptions {
  /** Whether the host has a playback seam (`ctx.playback`). */
  readonly playbackAvailable: boolean;
}

const statusText = (options: PipPanelOptions): string =>
  options.playbackAvailable
    ? "The page may refuse this; if it does, the app log says why."
    : "This host has no playback seam: the button cannot work.";

export const renderPipPanelHtml = (options: PipPanelOptions): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Picture in picture</title>",
    "<style>",
    LOUNGE_UI_STYLES,
    "html,body{margin:0;height:100%;overflow:hidden;background:transparent;user-select:none}",
    ".panel{justify-content:center;padding:0 14px}",
    "</style>",
    "</head>",
    '<body class="lounge-ui-scope">',
    '<div class="lounge-ui-panel lounge-ui-panel--fill panel">',
    `<button id="pip" class="lounge-ui-button lounge-ui-button--default"${options.playbackAvailable ? "" : " disabled"}>Picture in picture</button>`,
    `<div class="lounge-ui-hint" id="status">${statusText(options)}</div>`,
    "</div>",
    "<script>",
    'const button=document.getElementById("pip");',
    'const status=document.getElementById("status");',
    "const request=()=>{",
    "  const api=window.lounge;",
    "  if(!api){status.textContent='Bridge unavailable.';return;}",
    '  api.invoke("plugin-command",{pluginId:"picture-in-picture",action:"enter-pip"})',
    "    .then(()=>{status.textContent='Requested. If the page refused it, the app log says why.';},",
    "      ()=>{status.textContent='The app rejected the request (see the app log).';});",
    "};",
    'button.addEventListener("click",request);',
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
