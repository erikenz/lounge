/** The in-page overlay for `stats-for-nerds`. */
import { YOUTUBE_SELECTORS } from "@lounge/core";

import { formatStatNumber } from "./stats";

export const STATS_STATE = "__loungeStatsForNerds";

export interface LastFmStatsPayload {
  readonly listeners: number | null;
  readonly playcount: number | null;
  readonly tags: readonly string[];
}

export interface StatsPayload {
  readonly author: string;
  readonly genre: string | null;
  readonly lastFm: LastFmStatsPayload | null;
  readonly lastFmStatus: string;
  readonly subgenres: readonly string[] | null;
  readonly title: string;
  readonly videoId: string;
  readonly viewCount: number | null;
}

export const renderStatsScript = (payload: StatsPayload | null): string => {
  const data =
    payload === null
      ? "null"
      : JSON.stringify(payload).replaceAll("<", "\\u003c");
  return `(() => {
  const STATE_KEY = ${JSON.stringify(STATS_STATE)};
  const PAYLOAD = ${data};
  const formatStatNumber = ${formatStatNumber.toString()};
  const YTM = ${JSON.stringify(YOUTUBE_SELECTORS.music)};
  const VIDEO_SELECTOR = ${JSON.stringify(YOUTUBE_SELECTORS.media.video)};
  const findFirst = (selectors) => {
    for (const selector of selectors) {
      const element = doc.querySelector(selector);
      if (element) {
        return element;
      }
    }
    return null;
  };
  const previous = globalThis[STATE_KEY];
  const wasOpen = Boolean(previous && previous.isOpen);
  if (previous && typeof previous.teardown === "function") {
    previous.teardown();
  }
  const doc = document;
  const cleanups = [];

  const style = doc.createElement("style");
  style.id = "lounge-stats-style";
  style.textContent = [
    "#lounge-stats-button svg{display:block;pointer-events:none}",
    "#lounge-stats-overlay{position:fixed;right:16px;top:72px;z-index:2147483646;width:300px;max-width:calc(100vw - 32px);padding:10px 12px;border-radius:calc(var(--radius) * 1.8);background:var(--card);border:1px solid var(--border);color:var(--foreground);font:11px/1.5 var(--font-sans);box-shadow:0 12px 30px rgb(0 0 0 / 45%)}",
    "#lounge-stats-overlay h3{margin:0 0 2px;font-size:12px}",
    "#lounge-stats-overlay .sub{color:var(--muted-foreground);margin-bottom:8px;word-break:break-word}",
    "#lounge-stats-overlay .row{display:flex;justify-content:space-between;gap:10px;padding:1px 0}",
    "#lounge-stats-overlay .label{color:var(--muted-foreground)}",
    "#lounge-stats-overlay .value{text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}",
    "#lounge-stats-overlay .status{color:var(--warning);margin-top:6px}",
  ].join("\\n");
  doc.head.appendChild(style);
  cleanups.push(() => style.remove());

  const button = doc.createElement("button");
  button.type = "button";
  button.id = "lounge-stats-button";
  button.title = "Stats for nerds";
  button.setAttribute("aria-label", "Stats for nerds");
  button.className =
    "lounge-ui-button lounge-ui-button--ghost lounge-ui-button--icon-lg lounge-ui-scope";
  // A bar-chart glyph, matching the monochrome icon style of the player bar.
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  const bars = doc.createElementNS(svgNs, "path");
  bars.setAttribute(
    "d",
    "M4 20h3V10H4v10Zm6.5 0h3V4h-3v16ZM17 20h3v-7h-3v7Z"
  );
  svg.appendChild(bars);
  button.appendChild(svg);
  // Place the button right after the player bar's three-dots menu button, or
  // immediately to the left of the volume control when that menu is absent.
  // YTM's player bar itself opens the song view on click, so attach() only
  // moves our own node; the click handlers stop propagation separately.
  const findMoreMenu = () =>
    findFirst(YTM.playerBarMenuFallbacks) ||
    findFirst(YTM.playerBarMoreFallbacks);
  const findVolume = () => findFirst(YTM.playerBarVolumeFallbacks);
  const attach = () => {
    const menu = findMoreMenu();
    if (menu && menu.parentElement) {
      if (menu.nextSibling !== button) {
        menu.parentElement.insertBefore(button, menu.nextSibling);
      }
      return;
    }
    const volume = findVolume();
    if (volume && volume.parentElement) {
      if (volume.previousSibling !== button) {
        volume.parentElement.insertBefore(button, volume);
      }
      return;
    }
    const container =
      findFirst(YTM.playerBarContainerFallbacks) || doc.body;
    if (container && button.parentElement !== container) {
      container.appendChild(button);
    }
  };
  attach();
  let attachTimer = null;
  const scheduleAttach = () => {
    if (attachTimer !== null) {
      return;
    }
    attachTimer = setTimeout(() => {
      attachTimer = null;
      attach();
    }, 50);
  };
  const observer = new MutationObserver(scheduleAttach);
  observer.observe(doc.body, { childList: true, subtree: true });
  cleanups.push(() => {
    observer.disconnect();
    if (attachTimer !== null) {
      clearTimeout(attachTimer);
    }
  });

  const overlay = doc.createElement("div");
  overlay.id = "lounge-stats-overlay";
  overlay.className = "lounge-ui-scope";
  overlay.hidden = !wasOpen;
  const renderRows = (rows) => {
    for (const [label, value] of rows) {
      const row = doc.createElement("div");
      row.className = "row";
      const left = doc.createElement("span");
      left.className = "label";
      left.textContent = label;
      const right = doc.createElement("span");
      right.className = "value";
      right.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
      row.append(left, right);
      overlay.appendChild(row);
    }
  };
  const rebuild = () => {
    overlay.replaceChildren();
    const heading = doc.createElement("h3");
    heading.textContent = "Stats for nerds";
    overlay.appendChild(heading);
    if (PAYLOAD === null) {
      const waiting = doc.createElement("div");
      waiting.className = "sub";
      waiting.textContent = "Waiting for a track…";
      overlay.appendChild(waiting);
      return;
    }
    const sub = doc.createElement("div");
    sub.className = "sub";
    sub.textContent = PAYLOAD.title + " — " + PAYLOAD.author + " (" + PAYLOAD.videoId + ")";
    overlay.appendChild(sub);
    const lastFm = PAYLOAD.lastFm;
    const lastFmTags =
      lastFm !== null && lastFm.tags.length > 0 ? lastFm.tags.join(", ") : null;
    const subgenres =
      PAYLOAD.subgenres === null
        ? "Loading…"
        : Array.isArray(PAYLOAD.subgenres) && PAYLOAD.subgenres.length > 0
          ? PAYLOAD.subgenres.join(", ")
          : null;
    const rows = [
      ["Genre", PAYLOAD.genre],
      ["Subgenres", subgenres],
      [
        "YouTube views / plays",
        PAYLOAD.viewCount === null ? null : formatStatNumber(PAYLOAD.viewCount),
      ],
    ];
    if (lastFm !== null) {
      rows.push(
        [
          "Last.fm listeners",
          lastFm.listeners === null ? null : formatStatNumber(lastFm.listeners),
        ],
        [
          "Last.fm scrobbles",
          lastFm.playcount === null ? null : formatStatNumber(lastFm.playcount),
        ]
      );
      if (lastFmTags !== null) {
        rows.push(["Last.fm tags", lastFmTags]);
      }
    }
    renderRows(rows);
    const tech = doc.createElement("div");
    tech.className = "entries";
    overlay.appendChild(tech);
    const techRows = {};
    for (const label of ["Resolution", "Dropped frames", "Buffer", "Playback rate", "Volume", "Duration"]) {
      const row = doc.createElement("div");
      row.className = "row";
      const left = doc.createElement("span");
      left.className = "label";
      left.textContent = label;
      const right = doc.createElement("span");
      right.className = "value";
      right.textContent = "—";
      row.append(left, right);
      tech.appendChild(row);
      techRows[label] = right;
    }
    const updateTech = () => {
      const video = doc.querySelector(VIDEO_SELECTOR);
      if (!video) {
        return;
      }
      const width = Number(video.videoWidth) || 0;
      const height = Number(video.videoHeight) || 0;
      techRows["Resolution"].textContent = width > 0 && height > 0 ? width + "×" + height : "—";
      let dropped = "—";
      if (typeof video.getVideoPlaybackQuality === "function") {
        const quality = video.getVideoPlaybackQuality();
        dropped = quality.droppedVideoFrames + " / " + quality.totalVideoFrames;
      }
      techRows["Dropped frames"].textContent = dropped;
      let ahead = 0;
      const buffered = video.buffered;
      for (let index = 0; index < buffered.length; index += 1) {
        const start = buffered.start(index);
        const end = buffered.end(index);
        if (video.currentTime >= start && video.currentTime <= end) {
          ahead = Math.max(ahead, end - video.currentTime);
        }
      }
      techRows["Buffer"].textContent = ahead.toFixed(1) + "s";
      techRows["Playback rate"].textContent = Number(video.playbackRate).toFixed(2) + "×";
      techRows["Volume"].textContent = Math.round(Number(video.volume) * 100) + "%";
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      techRows["Duration"].textContent = Number.isFinite(video.currentTime)
        ? Math.floor(video.currentTime / 60) + ":" + String(Math.floor(video.currentTime % 60)).padStart(2, "0") + " / " + Math.floor(duration / 60) + ":" + String(Math.floor(duration % 60)).padStart(2, "0")
        : "—";
    };
    updateTech();
    const interval = setInterval(updateTech, 1000);
    cleanups.push(() => clearInterval(interval));
    if (lastFm !== null && PAYLOAD.lastFmStatus) {
      const status = doc.createElement("div");
      status.className = "status";
      status.textContent = PAYLOAD.lastFmStatus;
      overlay.appendChild(status);
    }
  };
  rebuild();
  doc.body.appendChild(overlay);
  const onToggle = (event) => {
    // The player bar opens the song view when a click bubbles up to it.
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    overlay.hidden = !overlay.hidden;
    if (state) {
      state.isOpen = !overlay.hidden;
    }
  };
  const swallow = (event) => {
    event.stopPropagation();
  };
  button.addEventListener("click", onToggle);
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick"]) {
    button.addEventListener(type, swallow);
  }
  const state = { isOpen: !overlay.hidden };
  const teardown = () => {
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch {}
    }
    button.removeEventListener("click", onToggle);
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick"]) {
      button.removeEventListener(type, swallow);
    }
    button.remove();
    overlay.remove();
  };
  globalThis[STATE_KEY] = { isOpen: state.isOpen, teardown };
})();`;
};

export const renderStatsTeardownScript = (): string => `(() => {
  const key = ${JSON.stringify(STATS_STATE)};
  const state = globalThis[key];
  if (state && typeof state.teardown === "function") {
    state.teardown();
  }
  delete globalThis[key];
})();`;
