/**
 * The plugin's own overlay document: one button.
 *
 * The button sends one `plugin-command` through the shared preload bridge and
 * reports what the bridge said. It deliberately does not claim the video IS in
 * picture-in-picture: the app cannot observe that, and the page can refuse the
 * request outright — the panel says both, rather than showing a state it does not
 * have.
 */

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
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;",
    "justify-content:center;height:100%;padding:0 14px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    "button{font:inherit;font-weight:600;color:#12121a;background:#9fe8c4;",
    "border:0;border-radius:8px;padding:8px 10px;cursor:pointer}",
    "button:disabled{background:#3a3a46;color:#7c7c8a;cursor:default}",
    ".hint{color:#7c7c8a;font-size:11px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    `<button id="pip"${options.playbackAvailable ? "" : " disabled"}>Picture in picture</button>`,
    `<div class="hint" id="status">${statusText(options)}</div>`,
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
