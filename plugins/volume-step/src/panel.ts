/**
 * The plugin's own overlay document: a `-` / `+` pair and a percentage readout.
 *
 * The buttons nudge a value held inside this window and send one `plugin-command`
 * per press through the shared preload bridge; main applies it with the plugin's
 * own `stepVolume`, so the panel and the component cannot disagree about the step
 * or about clamping. The last known level is rendered when the panel opens.
 */

export interface StepPanelOptions {
  /** Step the buttons apply, from the plugin config. */
  readonly step: number;
  /** Level to render, from the core snapshot. */
  readonly volume: number;
}

const percent = (value: number): number => Math.round(value * 100);

export const renderStepPanelHtml = (options: StepPanelOptions): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Volume step</title>",
    "<style>",
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;align-items:center;gap:10px;",
    "justify-content:center;height:100%;padding:0 14px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    "button{font:inherit;font-size:16px;font-weight:600;color:#12121a;",
    "background:#9fe8c4;border:0;border-radius:8px;width:36px;height:32px;",
    "cursor:pointer}",
    "button:active{background:#7ed4ac}",
    ".readout{flex:1;text-align:center;font-variant-numeric:tabular-nums;",
    "font-size:15px;font-weight:600}",
    ".hint{position:absolute;bottom:6px;left:0;right:0;text-align:center;",
    "color:#6f6f7c;font-size:10px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    '<button id="down" aria-label="Lower volume">-</button>',
    `<div class="readout" id="readout">${percent(options.volume)}%</div>`,
    '<button id="up" aria-label="Raise volume">+</button>',
    "</div>",
    '<div class="hint">Applies to the playing video.</div>',
    "<script>",
    `const STEP=${options.step};`,
    `let value=${options.volume};`,
    'const readout=document.getElementById("readout");',
    "const send=(direction)=>{",
    "  const api=window.lounge;",
    "  if(!api){return;}",
    '  api.invoke("plugin-command",{pluginId:"volume-step",action:"nudge",value:direction})',
    "    .catch(()=>{});",
    "};",
    "const show=()=>{readout.textContent=Math.round(value*100)+'%';};",
    "const nudge=(direction)=>{",
    "  value=Math.min(1,Math.max(0,Math.round((value+direction*STEP)*100)/100));",
    "  show();",
    "  send(direction);",
    "};",
    'document.getElementById("down").addEventListener("click",()=>{nudge(-1);});',
    'document.getElementById("up").addEventListener("click",()=>{nudge(1);});',
    "show();",
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
