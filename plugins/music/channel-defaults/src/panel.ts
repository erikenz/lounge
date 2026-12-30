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
import { escapeHtml } from "@lounge/plugin-kit";
import { LOUNGE_UI_STYLES } from "@lounge/ui/styles";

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
    '<div class="lounge-ui-list-row">',
    `<span class="lounge-ui-list-name" title="${name}">${name}</span>`,
    '<input class="level lounge-ui-input" type="number" min="0" max="1" step="0.01"',
    ` value="${value}" data-author="${name}" aria-label="${name} volume default">`,
    "</div>",
  ].join("");
};

export const renderChannelDefaultsPanelHtml = (
  options: ChannelDefaultsPanelOptions
): string => {
  const rows =
    options.channels.length === 0
      ? '<div class="lounge-ui-empty">No channels played yet.</div>'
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
    LOUNGE_UI_STYLES,
    "html,body{margin:0;height:100%;overflow:hidden;background:transparent;user-select:none}",
    ".level{width:64px;height:1.75rem;padding:2px 6px}",
    "</style>",
    "</head>",
    '<body class="lounge-ui-scope">',
    '<div class="lounge-ui-panel lounge-ui-panel--fill lounge-ui-panel--pad">',
    '<div class="lounge-ui-title">Channel defaults</div>',
    '<div class="lounge-ui-list">',
    rows,
    "</div>",
    '<div class="lounge-ui-hint" id="status">Defaults apply when the channel plays.</div>',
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
