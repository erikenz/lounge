/**
 * The panel document: a dark, self-contained `data:` page for the lyric view.
 *
 * Config is baked in at open time, exactly like every other cycle of the panel
 * contract: `translate` and `targetLang` are captured when `overlay()` runs, so a
 * changed setting applies to the next panel open (one plugin owning the same
 * overlay name twice throws `duplicate-overlay`, so a live re-render would mean
 * closing and reopening the panel).
 *
 * The script is assembled from real module functions rather than typed out as a
 * string: `installPanel` and the pure helpers are serialised with
 * `Function.prototype.toString`, which keeps one implementation that is both
 * typechecked and unit-tested. Every serialised function must stay
 * self-contained (see `./panel-runtime` and `./translate`).
 */
import { toJsonScriptLiteral } from "@lounge/plugin-kit";

import { computeActiveLineIndex } from "./active-line";
import type { SyncedLyricsConfig } from "./config";
import { installPanel } from "./panel-runtime";
import { fillLyricRow, isKnownLanguage } from "./row-view";
import {
  collectDetectedLanguage,
  collectTranslatedText,
  splitTranslatedLines,
  translateUrl,
  translationCacheKey,
} from "./translate";

/**
 * The overlay document's `<title>`, i.e. the panel window's title.
 *
 * Constant on purpose. The compositor floats a panel by matching its exact
 * window title (see `windowrules.lua`), and Electron takes that title from the
 * document, so anything track-dependent here stops the float rule from matching
 * the moment a track loads. The track and artist belong inside the panel, in
 * the header rows, where they already render.
 */
export const PANEL_DOCUMENT_TITLE = "Synced lyrics";

/**
 * The panel's program: the hooks object, then the installer call.
 *
 * Split out of the HTML so a test can parse it without a DOM and assert the
 * serialised code is valid JavaScript.
 */
export const renderPanelScript = (config: SyncedLyricsConfig): string => {
  const hooks = [
    `collectDetectedLanguage: ${collectDetectedLanguage.toString()}`,
    `collectTranslatedText: ${collectTranslatedText.toString()}`,
    `computeActiveLineIndex: ${computeActiveLineIndex.toString()}`,
    `fillLyricRow: ${fillLyricRow.toString()}`,
    `isKnownLanguage: ${isKnownLanguage.toString()}`,
    `splitTranslatedLines: ${splitTranslatedLines.toString()}`,
    `translateUrl: ${translateUrl.toString()}`,
    `translationCacheKey: ${translationCacheKey.toString()}`,
  ].join(",\n");

  return [
    `const hooks = {\n${hooks}\n};`,
    `(${installPanel.toString()})(${toJsonScriptLiteral(config)}, hooks);`,
  ].join("\n");
};

const PANEL_STYLES = [
  "html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;",
  "font:13px/1.45 system-ui,-apple-system,sans-serif;user-select:none}",
  ".panel{box-sizing:border-box;display:flex;flex-direction:column;height:100%;",
  "border-radius:12px;background:rgba(12,12,16,.94);",
  "border:1px solid rgba(255,255,255,.08);overflow:hidden}",
  ".header{padding:10px 14px 8px;border-bottom:1px solid rgba(255,255,255,.06)}",
  ".title{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;",
  "text-overflow:ellipsis}",
  ".subtitle{font-size:11px;color:#8a8a99;white-space:nowrap;overflow:hidden;",
  "text-overflow:ellipsis}",
  ".lines{flex:1;overflow-y:auto;padding:10px 14px 14px;scrollbar-width:thin}",
  // The size is a variable, not a literal: the runtime sets it from the config
  // baked into this panel (see `installPanel`), and the fallback only covers the
  // first paint, before the script has run.
  ".line{padding:3px 0;color:#9a9aa8;white-space:pre-wrap;",
  "font-size:var(--lyrics-font-size,16px);line-height:1.4;",
  "transition:color 120ms ease-out}",
  // Both texts are blocks in one row: the original lyric is the line the
  // listener reads, and the translation runs under it, smaller and dimmer but
  // still inside the highlight.
  ".line .lyrics{display:block}",
  ".line .translation{display:block;font-size:.85em;opacity:.75;font-weight:400}",
  ".line.active{color:#f6f6fa;font-weight:600}",
  ".status{min-height:15px;padding:0 14px 10px;font-size:11px;color:#7c7c8a}",
].join("");

export const renderSyncedLyricsPanelHtml = (
  config: SyncedLyricsConfig
): string =>
  [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>${PANEL_DOCUMENT_TITLE}</title>`,
    `<style>${PANEL_STYLES}</style>`,
    "</head>",
    "<body>",
    '<div class="panel">',
    '<div class="header">',
    '<div class="title" id="title">Lounge lyrics</div>',
    '<div class="subtitle" id="subtitle"></div>',
    "</div>",
    '<div class="lines" id="lines"></div>',
    '<div class="status" id="status">Waiting for the player…</div>',
    "</div>",
    "<script>",
    renderPanelScript(config),
    "</script>",
    "</body>",
    "</html>",
  ].join("\n");
