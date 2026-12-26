/**
 * The plugin's own overlay document: a read-only list of the three bindings.
 *
 * Nothing here writes anything — the bindings are config, the panel is a status
 * readout — so the document needs no bridge call and no event handler. It says
 * plainly whether the host supplied the seams the plugin needs, because that is
 * the one thing a user cannot otherwise tell from a dead key.
 */
import { t } from "@lounge/i18n";
import { escapeHtml } from "@lounge/plugin-kit";

import type { Bindings } from "./bindings";

export interface ShortcutsPanelOptions {
  /** Bindings in force, defaults already filled in. */
  readonly bindings: Bindings;
  /** Whether the host has a keyboard-shortcut registry (`ctx.keys`). */
  readonly keysAvailable: boolean;
  /** Whether the host has a transport seam (`ctx.transport`). */
  readonly transportAvailable: boolean;
}

const row = (label: string, accelerator: string): string =>
  [
    '<div class="row">',
    `<span class="label">${escapeHtml(label)}</span>`,
    `<span class="key">${escapeHtml(accelerator)}</span>`,
    "</div>",
  ].join("");

/** What the user can do about a missing seam. */
const statusText = (options: ShortcutsPanelOptions): string => {
  if (!options.keysAvailable) {
    return t("plugins.shortcuts.panel.noKeys");
  }
  if (!options.transportAvailable) {
    return t("plugins.shortcuts.panel.noTransport");
  }
  return t("plugins.shortcuts.panel.active");
};

export const renderShortcutsPanelHtml = (
  options: ShortcutsPanelOptions
): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>${escapeHtml(t("plugins.shortcuts.panel.title"))}</title>`,
    "<style>",
    "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
    "font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}",
    ".panel{box-sizing:border-box;display:flex;flex-direction:column;gap:6px;",
    "height:100%;padding:10px 12px;border-radius:10px;",
    "background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08)}",
    ".title{font-weight:600;letter-spacing:.02em}",
    ".row{display:flex;align-items:center;gap:8px}",
    ".label{flex:1;color:#c8c8d4}",
    ".key{font:11px/1.4 ui-monospace,SFMono-Regular,monospace;color:#9fe8c4;",
    "background:#1b1b23;border:1px solid rgba(255,255,255,.12);",
    "border-radius:6px;padding:2px 6px;overflow:hidden;text-overflow:ellipsis;",
    "white-space:nowrap;max-width:150px}",
    ".hint{color:#7c7c8a;font-size:11px}",
    "</style>",
    "</head>",
    "<body>",
    '<div class="panel">',
    `<div class="title">${escapeHtml(t("plugins.shortcuts.panel.title"))}</div>`,
    row(t("plugins.shortcuts.panel.playPause"), options.bindings.playPause),
    row(t("plugins.shortcuts.panel.next"), options.bindings.next),
    row(t("plugins.shortcuts.panel.previous"), options.bindings.previous),
    `<div class="hint" id="status">${escapeHtml(statusText(options))}</div>`,
    "</div>",
    "</body>",
    "</html>",
  ].join("\n");
