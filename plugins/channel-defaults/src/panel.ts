/**
 * The plugin's own overlay document: one list of played channels with a volume
 * default next to each.
 *
 * The rows are generated here, from this plugin's own config; the YouTube page is
 * never read. Channel names come from YouTube metadata, so they are escaped.
 *
 * Each row sends one `plugin-command` through the shared preload bridge when its
 * value is committed; main routes it to this plugin's own `setChannelDefault`.
 */

/** Minimal escaping: the names are not ours. */
const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export interface ChannelDefaultsPanelOptions {
  /** Authors that were played, newest first. */
  readonly channels: readonly string[];
  /** Stored defaults, keyed by author. */
  readonly defaults: Readonly<Record<string, number>>;
}

const row = (author: string, level: number | undefined): string => {
  const name = escapeHtml(author);
  const value = level === undefined ? "" : String(level);
  return [
    '<div class="row">',
    `<span class="name" title="${name}">${name}</span>`,
    '<input class="level" type="number" min="0" max="1" step="0.01"',
    ` value="${value}" data-author="${name}" aria-label="${name} volume default">`,
    "</div>",
  ].join("");
};

export const renderChannelDefaultsPanelHtml = (
  options: ChannelDefaultsPanelOptions
): string => {
  const rows =
    options.channels.length === 0
      ? '<div class="empty">No channels played yet.</div>'
      : options.channels
          .map((author) => row(author, options.defaults[author]))
          .join("\n");

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<title>Channel defaults</title>",
    "<style>",
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:6px;",
    "height:100%;padding:10px 12px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    ".title{font-weight:600;letter-spacing:.02em}",
    ".list{display:flex;flex-direction:column;gap:4px;overflow-y:auto;",
    "min-height:0;flex:1}",
    ".row{display:flex;align-items:center;gap:8px}",
    ".name{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;",
    "color:#c8c8d4}",
    ".level{width:64px;font:inherit;color:#9fe8c4;background:#1b1b23;",
    "border:1px solid rgba(255,255,255,.12);border-radius:6px;padding:2px 6px}",
    ".empty{color:#7c7c8a}",
    ".hint{color:#7c7c8a;font-size:11px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    '<div class="title">Channel defaults</div>',
    '<div class="list">',
    rows,
    "</div>",
    '<div class="hint" id="status">Defaults apply when the channel plays.</div>',
    "</div>",
    "<script>",
    'const status=document.getElementById("status");',
    "const send=(author,level)=>{",
    "  const api=window.lounge;",
    "  if(!api){status.textContent='Bridge unavailable.';return;}",
    '  api.invoke("plugin-command",{pluginId:"channel-defaults",action:"set-channel-default",value:{author:author,volume:level}})',
    "    .then(()=>{status.textContent='Saved '+author+': '+Math.round(level*100)+'%';},",
    "      ()=>{status.textContent='Could not save '+author+'.';});",
    "};",
    'document.querySelectorAll("input.level").forEach((input)=>{',
    '  input.addEventListener("change",()=>{',
    "    const level=Number(input.value);",
    "    const author=input.dataset.author;",
    "    if(!author||input.value.trim()===''||!Number.isFinite(level)||level<0||level>1){",
    "      status.textContent='Enter a level between 0 and 1.';return;",
    "    }",
    "    send(author,level);",
    "  });",
    "});",
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
};
