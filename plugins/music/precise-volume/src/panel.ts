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
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;",
    "justify-content:center;height:100%;padding:0 14px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    ".row{display:flex;align-items:center;justify-content:space-between;gap:10px}",
    ".label{font-weight:600;letter-spacing:.02em}",
    ".readout{font-variant-numeric:tabular-nums;color:#9fe8c4}",
    "input[type=range]{width:100%;accent-color:#9fe8c4;margin:0}",
    ".hint{color:#7c7c8a;font-size:11px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    '<div class="row"><span class="label">Volume</span>',
    `<span class="readout" id="readout">${Math.round(options.volume * 100)}%</span></div>`,
    `<input id="volume" type="range" min="0" max="1" step="${step}" value="${volume}">`,
    '<div class="hint">Applies to the playing video.</div>',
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
