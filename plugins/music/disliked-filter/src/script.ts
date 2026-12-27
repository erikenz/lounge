/**
 * The in-page half of `disliked-filter`.
 *
 * Watches for YouTube Music's own thumbs-down clicks (best effort, through a
 * list of candidate selectors), injects a small "Block" button as a reliable
 * fallback, and hides matching rows when a blocklist is supplied. Everything is
 * idempotent: re-injecting replaces the previous install, and the teardown
 * script removes all nodes, styles and listeners.
 */
export const DISLIKED_FILTER_STATE = "__loungeDislikedFilter";

export interface DislikedScriptOptions {
  readonly blockedIds: readonly string[];
  readonly hideInLists: boolean;
}

const DISLIKE_SELECTORS = [
  "#button-shape-dislike button",
  "#button-shape-dislike",
  "ytmusic-like-button-renderer #button-shape-dislike",
  '[aria-label*="Dislike" i]',
  '[title*="Dislike" i]',
];

export const renderDislikedFilterScript = (
  options: DislikedScriptOptions
): string => {
  const ids = options.blockedIds
    .filter((id) => /^[A-Za-z0-9_-]+$/u.test(id))
    .slice(0, 2000);
  return `(() => {
  const STATE_KEY = ${JSON.stringify(DISLIKED_FILTER_STATE)};
  const BLOCKED_IDS = ${JSON.stringify(ids)};
  const HIDE_IN_LISTS = ${JSON.stringify(options.hideInLists)};
  const DISLIKE_SELECTORS = ${JSON.stringify(DISLIKE_SELECTORS)};
  const previous = globalThis[STATE_KEY];
  if (previous && typeof previous.teardown === "function") {
    previous.teardown();
  }
  const doc = document;
  const send = (action) => {
    const api = globalThis.lounge;
    if (!api || typeof api.invoke !== "function") {
      return;
    }
    try {
      const answer = api.invoke("plugin-command", {
        pluginId: "disliked-filter",
        action,
      });
      if (answer && typeof answer.catch === "function") {
        answer.catch(() => null);
      }
    } catch {}
  };
  const onClick = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== "function") {
      return;
    }
    if (target.closest("#lounge-disliked-block")) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      send("block-current");
      return;
    }
    for (const selector of DISLIKE_SELECTORS) {
      if (target.closest(selector)) {
        send("block-current");
        return;
      }
    }
  };
  doc.addEventListener("click", onClick, true);

  const button = doc.createElement("button");
  button.type = "button";
  button.id = "lounge-disliked-block";
  button.title = "Block this track (skip and hide)";
  button.setAttribute("aria-label", "Block this track");
  button.textContent = "Block";
  button.style.cssText = [
    "background:transparent",
    "border:0",
    "color:inherit",
    "cursor:pointer",
    "font:600 11px/1 system-ui,sans-serif",
    "padding:6px 8px",
    "opacity:.85",
  ].join(";");
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    button.addEventListener(type, (event) => {
      event.stopPropagation();
    });
  }
  const findContainer = () =>
    doc.querySelector("#right-controls") ||
    doc.querySelector("ytmusic-player-bar") ||
    doc.body;
  const attachButton = () => {
    const container = findContainer();
    if (container && button.parentElement !== container) {
      container.appendChild(button);
    }
  };
  attachButton();
  const observer = new MutationObserver(() => {
    if (!doc.getElementById("lounge-disliked-block")) {
      attachButton();
    }
  });
  observer.observe(doc.body, { childList: true, subtree: true });

  let style = null;
  if (HIDE_IN_LISTS && BLOCKED_IDS.length > 0) {
    style = doc.createElement("style");
    style.id = "lounge-disliked-hide";
    const rules = [];
    for (const id of BLOCKED_IDS) {
      const match = 'a[href*="v=' + id + '"]';
      for (const tag of [
        "ytmusic-responsive-list-item-renderer",
        "ytmusic-player-queue-item",
        "ytmusic-two-row-item-renderer",
        "ytmusic-multi-row-list-item-renderer",
        "ytmusic-playlist-panel-video-wrapper-renderer",
      ]) {
        rules.push(tag + ":has(" + match + ")");
      }
    }
    style.textContent = rules.join(",") + "{display:none !important}";
    doc.head.appendChild(style);
  }

  globalThis[STATE_KEY] = {
    teardown: () => {
      observer.disconnect();
      doc.removeEventListener("click", onClick, true);
      button.remove();
      if (style) {
        style.remove();
      }
    },
  };
})();`;
};

export const renderDislikedFilterTeardownScript = (): string => `(() => {
  const key = ${JSON.stringify(DISLIKED_FILTER_STATE)};
  const state = globalThis[key];
  if (state && typeof state.teardown === "function") {
    state.teardown();
  }
  delete globalThis[key];
})();`;
