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
      ? '<p class="empty">No blocked tracks yet. Use the Block button in the player or dislike a track.</p>'
      : options.blocked
          .map((track) => {
            const label = [track.title, track.author]
              .filter(Boolean)
              .join(" — ");
            const safeLabel = escapeHtml(label === "" ? track.videoId : label);
            return `<div class="row"><span class="track" title="${escapeHtml(track.videoId)}">${safeLabel}</span><button type="button" data-video-id="${escapeHtml(track.videoId)}">Remove</button></div>`;
          })
          .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Blocked tracks</title>
<style>
html,body{margin:0;height:100%;background:transparent;color:#f2f2f5;font:12px/1.4 system-ui,-apple-system,sans-serif;user-select:none}
.panel{box-sizing:border-box;display:flex;flex-direction:column;gap:6px;height:100%;padding:10px 12px;border-radius:10px;background:rgba(14,14,18,.92);border:1px solid rgba(255,255,255,.08);overflow-y:auto}
.title{font-weight:600;letter-spacing:.02em}
.empty{color:#7c7c8a;margin:0}
.row{display:flex;align-items:center;gap:8px}
.track{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{background:#22222b;border:1px solid #26262e;border-radius:5px;color:#f2f2f5;cursor:pointer;font:inherit;padding:2px 7px}
button:hover{border-color:#7ad3c3}
</style>
</head>
<body>
<div class="panel">
<div class="title">Blocked tracks</div>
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
