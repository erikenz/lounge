/**
 * The plugin's own overlay document: one small dark card, no framework.
 *
 * Everything rendered here belongs to this plugin. The YouTube page is never
 * touched, and the panel is loaded from a `data:` URL, so it has no network
 * access of its own.
 *
 * The inline script talks to the app through the preload bridge the overlay
 * window now shares with the music window: the readout moves immediately so the
 * panel stays responsive, and one `plugin-command` carries the intent to main,
 * where the plugin's own handler applies it. The authoritative level lives in the
 * store, not in this document.
 */
import { LOUNGE_UI_STYLES } from "@lounge/ui/styles";

export interface VolumePanelOptions {
  /** Slider granularity, from the plugin config. */
  readonly step: number;
  /** Level to render the slider at, from the core snapshot. */
  readonly volume: number;
}

export const renderVolumePanelHtml = (options: VolumePanelOptions): string => {
  const step = String(options.step);
  const volume = String(options.volume);

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Precise volume</title>",
    "<style>",
    LOUNGE_UI_STYLES,
    "html,body{margin:0;height:100%;overflow:hidden;background:transparent;user-select:none}",
    ".panel{justify-content:center;padding:0 14px}",
    ".row{justify-content:space-between;gap:10px}",
    "input[type=range]{width:100%;accent-color:var(--ring);margin:0}",
    "</style>",
    "</head>",
    '<body class="lounge-ui-scope">',
    '<div class="lounge-ui-panel lounge-ui-panel--fill panel">',
    '<div class="lounge-ui-list-row row"><span class="lounge-ui-title">Volume</span>',
    `<span class="lounge-ui-readout" id="readout">${Math.round(options.volume * 100)}%</span></div>`,
    `<input id="volume" type="range" min="0" max="1" step="${step}" value="${volume}">`,
    '<div class="lounge-ui-hint">Applies to the playing video.</div>',
    "</div>",
    "<script>",
    'const slider=document.getElementById("volume");',
    'const readout=document.getElementById("readout");',
    "const send=(level)=>{",
    "  const api=window.lounge;",
    "  if(!api){return;}",
    '  api.invoke("plugin-command",{pluginId:"precise-volume",action:"set-volume",value:level})',
    "    .catch(()=>{});",
    "};",
    "const sync=()=>{readout.textContent=Math.round(Number(slider.value)*100)+'%';};",
    'slider.addEventListener("input",sync);',
    'slider.addEventListener("change",()=>{send(Number(slider.value));});',
    "sync();",
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
};
