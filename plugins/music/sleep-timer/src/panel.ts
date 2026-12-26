/**
 * The plugin's own overlay document: a big remaining-time readout, three preset
 * lengths and a cancel button.
 *
 * Each button sends one `plugin-command` through the shared preload bridge; main
 * validates the length and hands it to the plugin, whose component owns the
 * deadline and sends `pause` to the app's transport seam at zero.
 *
 * The panel also counts down on its own from the moment it asked for a timer, so
 * the readout moves while the window is up. That countdown is DISPLAY ONLY: its
 * deadline is computed here, a few milliseconds away from the component's, so a
 * second or so of drift is expected — and irrelevant, because the component is
 * the only authority on when playback actually pauses. A hidden or reloaded
 * panel loses its countdown and simply shows the idle length again.
 */

/** The lengths the panel offers, in minutes. */
export const PRESET_MINUTES = [15, 30, 60] as const;

export interface SleepTimerPanelOptions {
  /** Length the readout shows while idle, from the plugin config. */
  readonly defaultMinutes: number;
  /** Whether the host has a transport seam, i.e. whether zero can pause. */
  readonly transportAvailable: boolean;
}

const presetsHtml = (): string =>
  PRESET_MINUTES.map(
    (minutes) => `<button data-minutes="${minutes}">${minutes} min</button>`
  ).join("\n");

const idleHint = (transportAvailable: boolean): string =>
  transportAvailable
    ? "Pick a length; playback pauses at zero."
    : "This host cannot pause playback.";

const runningHint = (transportAvailable: boolean): string =>
  transportAvailable
    ? "Counting down; playback pauses at zero."
    : "Counting down; this host cannot pause playback.";

export const renderSleepTimerPanelHtml = (
  options: SleepTimerPanelOptions
): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Sleep timer</title>",
    "<style>",
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:8px;",
    "justify-content:center;height:100%;padding:10px 14px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    ".readout{text-align:center;font-size:30px;font-weight:600;",
    "font-variant-numeric:tabular-nums;letter-spacing:.02em}",
    ".presets{display:flex;gap:6px}",
    "button{font:inherit;font-weight:600;color:#12121a;background:#9fe8c4;",
    "border:0;border-radius:8px;padding:6px 0;cursor:pointer}",
    ".presets button{flex:1}",
    "#cancel{background:#3a3a46;color:#e6e6ee}",
    "button:disabled{background:#26262f;color:#6f6f7c;cursor:default}",
    ".hint{color:#7c7c8a;font-size:11px;text-align:center}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    '<div class="readout" id="readout"></div>',
    '<div class="presets">',
    presetsHtml(),
    "</div>",
    '<button id="cancel" disabled>Cancel</button>',
    `<div class="hint" id="status">${idleHint(options.transportAvailable)}</div>`,
    "</div>",
    "<script>",
    'const PLUGIN_ID="sleep-timer";',
    `const IDLE_MS=${options.defaultMinutes * 60_000};`,
    `const IDLE_HINT=${JSON.stringify(idleHint(options.transportAvailable))};`,
    `const RUNNING_HINT=${JSON.stringify(runningHint(options.transportAvailable))};`,
    "const readout=document.getElementById('readout');",
    "const status=document.getElementById('status');",
    "const cancelButton=document.getElementById('cancel');",
    // Display-only countdown: the component owns the deadline that pauses.
    "let deadline=0;",
    "let ticker=null;",
    "const format=(ms)=>{",
    "  const total=Math.max(0,Math.ceil(ms/1000));",
    "  const minutes=Math.floor(total/60);",
    "  const seconds=total%60;",
    "  return (minutes<10?'0':'')+minutes+':'+(seconds<10?'0':'')+seconds;",
    "};",
    "const show=(ms)=>{readout.textContent=format(ms);};",
    "const send=(action,value)=>{",
    "  const api=window.lounge;",
    "  if(!api){status.textContent='Bridge unavailable.';return;}",
    "  const command=value===undefined",
    "    ?{pluginId:PLUGIN_ID,action}",
    "    :{pluginId:PLUGIN_ID,action,value};",
    "  api.invoke('plugin-command',command).catch(()=>{});",
    "};",
    "const stopTicker=()=>{",
    "  if(ticker!==null){clearInterval(ticker);ticker=null;}",
    "};",
    "const setRunning=(running)=>{",
    "  cancelButton.disabled=!running;",
    "  status.textContent=running?RUNNING_HINT:IDLE_HINT;",
    "};",
    "const tick=()=>{",
    "  if(deadline===0){return;}",
    "  if(Date.now()>=deadline){",
    "    deadline=0;",
    "    stopTicker();",
    "    setRunning(false);",
    "    show(0);",
    "    return;",
    "  }",
    "  show(deadline-Date.now());",
    "};",
    "const start=(minutes)=>{",
    "  deadline=Date.now()+minutes*60000;",
    "  stopTicker();",
    "  ticker=setInterval(tick,250);",
    "  setRunning(true);",
    "  show(minutes*60000);",
    "  send('start',minutes);",
    "};",
    "const cancel=()=>{",
    "  deadline=0;",
    "  stopTicker();",
    "  setRunning(false);",
    "  show(IDLE_MS);",
    "  send('cancel');",
    "};",
    'document.querySelectorAll("button[data-minutes]").forEach((button)=>{',
    "  button.addEventListener('click',()=>{start(Number(button.dataset.minutes));});",
    "});",
    "cancelButton.addEventListener('click',cancel);",
    "show(IDLE_MS);",
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
