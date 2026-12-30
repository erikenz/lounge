/**
 * The together panel document.
 *
 * The runtime is a self-contained DOM program serialised with
 * `Function.prototype.toString`; it uses no module imports inside the overlay.
 * The stylesheet is the shared Lounge UI stylesheet plus a few layout rules
 * that only exist for this panel.
 */
import { toJsonScriptLiteral } from "@lounge/plugin-kit";
import { LOUNGE_UI_STYLES } from "@lounge/ui/styles";

import { installTogetherPanel } from "./panel-runtime";

export const PANEL_DOCUMENT_TITLE = "Together";

export const renderTogetherPanelScript = (pluginId: string): string =>
  `(${installTogetherPanel.toString()})(${toJsonScriptLiteral(pluginId)});`;

const PANEL_STYLES = [
  LOUNGE_UI_STYLES,
  "*{box-sizing:border-box}",
  "html,body{margin:0;height:100%;overflow:hidden;background:transparent;color:var(--foreground);font-family:var(--font-sans);font-size:12px;user-select:none;overflow:hidden}",
  "[hidden]{display:none!important}",
  ".panel{height:100%;display:flex;flex-direction:column;min-height:0;overflow:hidden;border-radius:calc(var(--radius) * 2);background:var(--background);color:var(--foreground)}",
  ".app-header{display:flex;align-items:center;gap:10px;padding:14px 16px 12px;border-bottom:1px solid var(--border);background:color-mix(in oklab, var(--card) 55%, transparent);flex:none}",
  ".brand-mark{position:relative;width:28px;height:28px;border-radius:9px;flex:none;border:1px solid color-mix(in oklab, var(--primary) 35%, var(--border));background:color-mix(in oklab, var(--primary) 14%, var(--secondary))}",
  '.brand-mark::before{content:"";position:absolute;inset:8px;border-radius:50%;background:var(--primary);box-shadow:0 0 0 3px color-mix(in oklab, var(--primary) 22%, transparent)}',
  ".brand-text{display:flex;flex-direction:column;gap:1px;min-width:0}",
  ".title{font-size:14px;font-weight:600;line-height:1.25;letter-spacing:-.01em}",
  ".subtitle{font-size:11px;line-height:1.35;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".content{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:12px 16px 16px;display:flex;flex-direction:column;gap:10px;scrollbar-width:thin}",
  ".view{display:flex;flex-direction:column;gap:10px}",
  ".card{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--border);border-radius:10px;background:color-mix(in oklab, var(--card) 72%, transparent)}",
  ".card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:18px}",
  ".card-title{font-size:12px;font-weight:600;letter-spacing:.005em;color:var(--foreground)}",
  ".desc{margin:0;font-size:11px;line-height:1.45;color:var(--muted-foreground)}",
  ".hint{margin:0;font-size:10.5px;line-height:1.4;color:var(--muted-foreground)}",
  ".hint:empty{display:none}",
  ".footnote{margin:0;font-size:10.5px;line-height:1.45;color:var(--muted-foreground)}",
  ".row{display:flex;align-items:center;gap:6px;min-width:0}",
  ".grow{flex:1;min-width:0}",
  ".field{height:32px;min-width:0;padding:0 10px;border:1px solid var(--border);border-radius:8px;background:color-mix(in oklab, var(--input) 35%, transparent);color:var(--foreground);font:inherit;font-size:12px;outline:none}",
  ".field::placeholder{color:var(--muted-foreground)}",
  ".field:hover{border-color:color-mix(in oklab, var(--muted-foreground) 35%, var(--border))}",
  ".field:focus{border-color:var(--ring);box-shadow:0 0 0 2px color-mix(in oklab, var(--ring) 20%, transparent)}",
  ".field:disabled{opacity:.55;cursor:not-allowed}",
  "select.field{padding-right:26px;appearance:none;background-image:var(--lounge-ui-chevron);background-position:right 8px center;background-repeat:no-repeat;background-size:12px 12px}",
  "select.field option{background:var(--popover);color:var(--popover-foreground)}",
  ".panel .lounge-ui-button{display:inline-flex;align-items:center;justify-content:center;height:30px;padding-inline:11px;font-size:12px;font-weight:500;border-radius:8px}",
  ".panel .lounge-ui-button.compact{height:24px;padding-inline:8px;font-size:11px;border-radius:6px}",
  ".panel .lounge-ui-button.block{width:100%;height:32px}",
  ".panel .lounge-ui-button--ghost{background:transparent;color:var(--muted-foreground)}",
  ".panel .lounge-ui-button--ghost:hover{background:var(--secondary);color:var(--foreground)}",
  ".panel .lounge-ui-button--secondary{border-color:var(--border);background:var(--secondary);color:var(--secondary-foreground)}",
  ".panel .lounge-ui-button--destructive{border-color:color-mix(in oklab, var(--destructive) 35%, transparent)}",
  ".notice-bar,.error-bar,.reconnect-banner{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid transparent;border-radius:8px;font-size:11px;line-height:1.4}",
  ".notice-bar{border-color:color-mix(in oklab, var(--primary) 25%, var(--border));background:color-mix(in oklab, var(--primary) 10%, transparent);color:var(--foreground)}",
  ".notice-dot,.error-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--primary)}",
  ".error-bar{border-color:color-mix(in oklab, var(--destructive) 35%, transparent);background:color-mix(in oklab, var(--destructive) 12%, transparent);color:var(--destructive)}",
  ".error-dot{background:var(--destructive)}",
  ".reconnect-banner{border-color:color-mix(in oklab, var(--warning) 35%, transparent);background:color-mix(in oklab, var(--warning) 12%, transparent);color:var(--warning)}",
  ".badge{display:inline-flex;align-items:center;height:19px;padding:0 8px;border:1px solid var(--border);border-radius:999px;background:var(--secondary);color:var(--secondary-foreground);font-size:10px;font-weight:600;letter-spacing:.03em;line-height:1;text-transform:uppercase;white-space:nowrap}",
  ".badge-host{border-color:color-mix(in oklab, var(--primary) 35%, transparent);background:color-mix(in oklab, var(--primary) 16%, transparent);color:var(--primary)}",
  ".count-pill{display:inline-flex;align-items:center;justify-content:center;min-width:19px;height:19px;padding:0 6px;border-radius:999px;background:var(--secondary);color:var(--muted-foreground);font-size:10px;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;margin-left:auto}",
  ".code-row{align-items:stretch}",
  ".room-code{display:flex;align-items:center;height:32px;padding:0 10px;border:1px solid var(--border);border-radius:8px;background:color-mix(in oklab, var(--input) 30%, transparent);font-family:var(--font-mono, monospace);font-size:12px;font-weight:500;letter-spacing:.03em;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;user-select:text}",
  ".code-copy{align-self:stretch;height:auto!important}",
  ".status-line{display:flex;align-items:center;gap:6px;font-size:10.5px;color:var(--muted-foreground)}",
  ".status-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--primary)}",
  ".status-line-warning{color:var(--warning)}",
  ".status-line-warning .status-dot{background:var(--warning)}",
  ".track-title{font-size:13px;font-weight:500;line-height:1.35;color:var(--foreground);overflow-wrap:anywhere}",
  ".track-title.empty{font-weight:400;color:var(--muted-foreground)}",
  ".track-meta{min-height:15px;font-size:11px;line-height:1.4;color:var(--muted-foreground);overflow-wrap:anywhere}",
  ".controls{margin-top:2px;gap:6px}",
  ".prompt{display:flex;flex-direction:column;gap:7px;padding:11px 12px;border:1px solid color-mix(in oklab, var(--primary) 50%, var(--border));border-radius:10px;background:color-mix(in oklab, var(--primary) 9%, var(--card))}",
  ".prompt-label{font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--primary)}",
  ".prompt-text{font-size:12px;line-height:1.45;color:var(--foreground)}",
  ".prompt-buttons{display:flex;flex-wrap:wrap;gap:6px}",
  ".import-status{min-height:0}",
  ".queue-list{display:flex;flex-direction:column;border-top:1px solid var(--border);margin-top:2px}",
  ".queue-item{display:flex;flex-direction:column;gap:6px;padding:9px 0;border-bottom:1px solid color-mix(in oklab, var(--border) 65%, transparent)}",
  ".queue-item:last-child{border-bottom:0;padding-bottom:0}",
  ".queue-item-head{display:flex;gap:7px;min-width:0}",
  ".queue-index{min-width:14px;padding-top:2px;font-size:10px;color:var(--muted-foreground);font-variant-numeric:tabular-nums}",
  ".queue-item-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}",
  ".queue-item-title{font-size:12px;line-height:1.35;color:var(--foreground);overflow-wrap:anywhere}",
  ".queue-item-title.current{font-weight:500;color:var(--primary)}",
  ".queue-meta{font-size:10.5px;line-height:1.35;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".queue-item-actions{display:flex;flex-wrap:wrap;gap:4px;padding-left:21px}",
  ".participant-list{display:flex;flex-direction:column;gap:5px}",
  ".participant-row{display:flex;align-items:center;gap:8px;min-width:0;padding:1px 0}",
  ".participant-avatar{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;flex:none;border:1px solid var(--border);background:var(--secondary);color:var(--secondary-foreground);font-size:10px;font-weight:600;line-height:1}",
  ".participant-avatar-host{border-color:color-mix(in oklab, var(--primary) 40%, var(--border));background:color-mix(in oklab, var(--primary) 16%, var(--secondary));color:var(--primary)}",
  ".participant-name{font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".participant-row.offline .participant-name{opacity:.55}",
  ".tag{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:999px;background:var(--secondary);color:var(--muted-foreground);font-size:10px;line-height:1;white-space:nowrap}",
  ".tag-host{background:color-mix(in oklab, var(--primary) 16%, transparent);color:var(--primary)}",
  ".tag-offline{background:color-mix(in oklab, var(--warning) 14%, transparent);color:var(--warning)}",
  ".empty-state{padding:8px 0 2px;font-size:11px;line-height:1.45;color:var(--muted-foreground)}",
  ".room-footer{display:flex;flex-direction:column;gap:8px;padding-top:2px}",
  ".actions-row{display:flex;flex-wrap:wrap;gap:8px}",
  ".actions-row .lounge-ui-button{flex:1;min-width:110px}",
].join("\n");

export const renderTogetherPanelHtml = (pluginId: string): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>${PANEL_DOCUMENT_TITLE}</title>`,
    `<style>${PANEL_STYLES}</style>`,
    "</head>",
    '<body class="lounge-ui-scope">',
    "<script>",
    renderTogetherPanelScript(pluginId),
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
