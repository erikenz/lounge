/**
 * The plugin's own overlay document: one button that copies the current track.
 *
 * The clipboard call runs in this window's own document, which is allowed: it is
 * our page, loaded from a `data:` URL, not the YouTube page. The button then sends
 * one `plugin-command` through the shared preload bridge, so the copy and the skip
 * record travel together: main routes it to this plugin's own `recordSkip`.
 */

export interface SkipPanelOptions {
  /** Current `title — author`, already formatted; empty when nothing plays. */
  readonly label: string;
  /** How many ids the local skip list holds right now. */
  readonly skipped: number;
  /** The playing track's id, the value the command records; null when idle. */
  readonly videoId: string | null;
}

/** A JS string literal that cannot close the surrounding `<script>` element. */
const toScriptLiteral = (value: string): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

/** Minimal escaping: the label comes from YouTube metadata, not from us. */
export const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const statusLine = (skipped: number, hasTrack: boolean): string =>
  hasTrack
    ? `${skipped} on the skip list`
    : `Nothing playing. ${skipped} on the skip list.`;

export const renderSkipPanelHtml = (options: SkipPanelOptions): string => {
  const hasTrack = options.label.length > 0 && options.videoId !== null;
  const label = toScriptLiteral(options.label);
  const videoId = toScriptLiteral(options.videoId ?? "");
  const heading = hasTrack ? escapeHtml(options.label) : "Nothing playing";

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Skip list</title>",
    "<style>",
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:10px;",
    "justify-content:center;height:100%;padding:0 14px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    "button{font:inherit;font-weight:600;color:#12121a;background:#9fe8c4;",
    "border:0;border-radius:8px;padding:8px 10px;cursor:pointer}",
    "button:disabled{background:#3a3a46;color:#7c7c8a;cursor:default}",
    ".track{color:#9a9aa8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hint{color:#7c7c8a;font-size:11px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    `<div class="track">${heading}</div>`,
    `<button id="copy"${hasTrack ? "" : " disabled"}>Copy &amp; mark skip</button>`,
    '<div class="hint" id="status">',
    escapeHtml(statusLine(options.skipped, hasTrack)),
    "</div>",
    "</div>",
    "<script>",
    `const LABEL=${label};`,
    `const VIDEO_ID=${videoId};`,
    'const button=document.getElementById("copy");',
    'const status=document.getElementById("status");',
    "const copy=()=>navigator.clipboard.writeText(LABEL).then(",
    "  ()=>true,",
    "  ()=>false,",
    ");",
    "const mark=(copied)=>{",
    "  const show=(recorded)=>{",
    "    status.textContent=copied",
    '      ?(recorded?"Copied and marked for skipping.":"Copied, but the skip was not recorded.")',
    '      :(recorded?"Clipboard unavailable; marked for skipping.":"Clipboard and skip were both unavailable.");',
    "  };",
    "  const api=window.lounge;",
    "  if(!api){show(false);return;}",
    '  api.invoke("plugin-command",{pluginId:"skip-clipboard",action:"record-skip",value:VIDEO_ID})',
    "    .then(()=>{show(true);},()=>{show(false);});",
    "};",
    'button.addEventListener("click",()=>{copy().then(mark);});',
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
};
