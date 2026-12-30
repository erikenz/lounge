import { LOUNGE_UI_STYLES } from "@lounge/ui/styles";

import type { BlockedTrack } from "./blocklist";

export interface DislikedPanelOptions {
  readonly blocked: readonly BlockedTrack[];
}

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const renderDislikedPanelHtml = (
  options: DislikedPanelOptions
): string => {
  const rows =
    options.blocked.length === 0
      ? '<p class="lounge-ui-empty">No blocked tracks yet. Use the Block button in the player or dislike a track.</p>'
      : options.blocked
          .map((track) => {
            const label = [track.title, track.author]
              .filter(Boolean)
              .join(" — ");
            const safeLabel = escapeHtml(label === "" ? track.videoId : label);
            return `<div class="row lounge-ui-list-row"><span class="lounge-ui-list-name" title="${escapeHtml(track.videoId)}">${safeLabel}</span><button class="lounge-ui-button lounge-ui-button--outline lounge-ui-button--sm" type="button" data-video-id="${escapeHtml(track.videoId)}">Remove</button></div>`;
          })
          .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Blocked tracks</title>
<style>
${LOUNGE_UI_STYLES}
html,body{margin:0;height:100%;overflow:hidden;background:transparent;user-select:none}
.panel{overflow-y:auto}
</style>
</head>
<body class="lounge-ui-scope">
<div class="lounge-ui-panel lounge-ui-panel--fill lounge-ui-panel--pad panel">
<div class="lounge-ui-title">Blocked tracks</div>
${rows}
</div>
<script>
const remove = (button) => {
  const videoId = button.getAttribute("data-video-id");
  const api = window.lounge;
  if (!api || !videoId) { return; }
  api.invoke("plugin-command", { pluginId: "disliked-filter", action: "unblock", value: videoId })
    .then(() => { button.closest(".row")?.remove(); })
    .catch(() => {});
};
document.querySelectorAll("button[data-video-id]").forEach((button) => {
  button.addEventListener("click", () => remove(button));
});
</script>
</body>
</html>`;
};
