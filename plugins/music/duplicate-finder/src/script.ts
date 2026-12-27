/**
 * The in-page half of `duplicate-finder`: adds "Find duplicates" to the
 * playlist header's three-dot action menu and renders the results dialog
 * (exact matches and variants) with unchecked checkboxes and a confirmation
 * step before removal.
 */
import type { DuplicateGroup } from "./duplicates";

export const DUPLICATE_FINDER_STATE = "__loungeDuplicateFinder";

export interface DuplicateDialogPayload {
  readonly editable: boolean;
  readonly exact: readonly DuplicateGroup[];
  readonly playlistId: string;
  readonly status?: string;
  readonly title?: string;
  readonly total?: number;
  readonly variants: readonly DuplicateGroup[];
}

export type { DuplicateEntry, DuplicateGroup } from "./duplicates";

export const renderDuplicateFinderScript = (
  payload?: DuplicateDialogPayload
): string => {
  const data =
    payload === undefined
      ? "null"
      : JSON.stringify(payload).replaceAll("<", "\\u003c");
  return `(() => {
  const STATE_KEY = ${JSON.stringify(DUPLICATE_FINDER_STATE)};
  const PAYLOAD = ${data};
  const previous = globalThis[STATE_KEY];
  if (previous && typeof previous.teardown === "function") {
    previous.teardown();
  }
  const doc = document;
  const cleanups = [];
  const send = (action, value) => {
    const api = globalThis.lounge;
    if (!api || typeof api.invoke !== "function") {
      return;
    }
    try {
      const answer = api.invoke("plugin-command", {
        pluginId: "duplicate-finder",
        action,
        value,
      });
      if (answer && typeof answer.catch === "function") {
        answer.catch(() => null);
      }
    } catch {}
  };
  const currentPlaylistId = () => {
    try {
      return new URL(globalThis.location.href).searchParams.get("list");
    } catch {
      return null;
    }
  };
  const makeButton = (label, className) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = label;
    if (className) {
      button.className = className;
    }
    return button;
  };

  const style = doc.createElement("style");
  style.id = "lounge-duplicate-style";
  style.textContent = [
    ".lounge-duplicate-menu-item{display:flex;align-items:center;gap:16px;box-sizing:border-box;width:100%;height:48px;margin:0;padding:0 16px;border:0;background:transparent;color:#fff;cursor:pointer;font:400 14px/1.4 Roboto,'Noto Naskh Arabic UI',Arial,sans-serif;text-align:left}",
    ".lounge-duplicate-menu-item:hover,.lounge-duplicate-menu-item:focus-visible{background:rgba(255,255,255,.1);outline:none}",
    ".lounge-duplicate-menu-item svg{width:18px;height:18px;flex:0 0 18px;fill:currentColor}",
    "#lounge-duplicate-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.55)}",
    ".lounge-duplicate-dialog{box-sizing:border-box;width:560px;max-width:100%;max-height:80vh;display:flex;flex-direction:column;border:1px solid #26262e;border-radius:12px;background:#17171d;color:#e7e7ea;font:12px/1.5 system-ui,sans-serif;box-shadow:0 16px 40px rgba(0,0,0,.55);overflow:hidden}",
    ".lounge-duplicate-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #26262e}",
    ".lounge-duplicate-head h2{margin:0;font-size:13px;font-weight:600}",
    ".lounge-duplicate-sub{color:#8b8b95;font-size:11px}",
    ".lounge-duplicate-close{margin-left:auto;background:none;border:0;color:#8b8b95;cursor:pointer;font-size:15px;line-height:1;padding:2px 5px}",
    ".lounge-duplicate-body{padding:12px 14px;overflow-y:auto;min-height:0}",
    ".lounge-duplicate-section{margin:0 0 12px}",
    ".lounge-duplicate-section h3{margin:0 0 6px;color:#8b8b95;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase}",
    ".lounge-duplicate-group{margin:0 0 10px;padding:8px 10px;border:1px solid #26262e;border-radius:8px;background:#101014}",
    ".lounge-duplicate-group-label{font-weight:600;margin-bottom:4px}",
    ".lounge-duplicate-row{display:flex;align-items:flex-start;gap:8px;padding:2px 0}",
    ".lounge-duplicate-row input{margin-top:3px;accent-color:#7ad3c3}",
    ".lounge-duplicate-foot{display:flex;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid #26262e}",
    ".lounge-duplicate-dialog button{background:#22222b;border:1px solid #26262e;border-radius:6px;color:#e7e7ea;cursor:pointer;font:inherit;padding:4px 10px}",
    ".lounge-duplicate-dialog button:hover{border-color:#7ad3c3}",
    ".lounge-duplicate-dialog button.danger{border-color:#e06a6a;color:#e06a6a}",
    ".lounge-duplicate-dialog button:disabled{opacity:.55;cursor:default}",
    ".lounge-duplicate-status{color:#e0a26a;margin:0 0 8px}",
    ".lounge-duplicate-confirm{margin-top:10px;padding:10px;border:1px solid #e06a6a;border-radius:8px;background:#1d1416}",
    ".lounge-duplicate-confirm p{margin:0 0 8px}",
    ".lounge-duplicate-confirm-actions{display:flex;justify-content:flex-end;gap:8px}",
  ].join("\\n");
  doc.head.appendChild(style);
  cleanups.push(() => style.remove());

  const SVG_NS = "http://www.w3.org/2000/svg";
  const makeDuplicateMenuItem = () => {
    const item = doc.createElement("button");
    item.type = "button";
    item.className = "lounge-duplicate-menu-item";
    item.setAttribute("role", "menuitem");
    const icon = doc.createElementNS(SVG_NS, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("width", "18");
    icon.setAttribute("height", "18");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute(
      "d",
      "M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"
    );
    icon.appendChild(path);
    const label = doc.createElement("span");
    label.textContent = "Find duplicates";
    item.append(icon, label);
    item.addEventListener("click", (event) => {
      if (event) {
        if (typeof event.preventDefault === "function") {
          event.preventDefault();
        }
        if (typeof event.stopPropagation === "function") {
          event.stopPropagation();
        }
      }
      const playlistId = currentPlaylistId();
      const menu = item.closest("ytmusic-menu-popup-renderer");
      const closeButton = menu
        ? menu.querySelector("#hidden-close-button")
        : null;
      if (closeButton && typeof closeButton.click === "function") {
        closeButton.click();
      }
      if (playlistId) {
        send("analyze", { playlistId });
      }
    });
    return item;
  };

  let menuRequestedAt = 0;
  const findOpenMenuList = () => {
    for (const menu of doc.querySelectorAll("ytmusic-menu-popup-renderer")) {
      const rect = menu.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      const list = menu.querySelector("tp-yt-paper-listbox#items");
      if (list) {
        return list;
      }
    }
    return null;
  };
  const attachMenu = () => {
    if (!currentPlaylistId()) {
      return;
    }
    const list = findOpenMenuList();
    if (!list) {
      return;
    }
    const recent = Date.now() - menuRequestedAt < 1500;
    const text = list.textContent || "";
    if (!recent && !/Find in playlist|Delete playlist|Pin to Listen again/.test(text)) {
      return;
    }
    if (list.querySelector(".lounge-duplicate-menu-item")) {
      return;
    }
    const item = makeDuplicateMenuItem();
    const anchor = [...list.children].find((entry) =>
      /^\\s*Find in playlist\\s*$/i.test(entry.textContent || "")
    );
    if (anchor && anchor.parentElement === list) {
      anchor.after(item);
    } else {
      list.prepend(item);
    }
    const menu = list.closest("ytmusic-menu-popup-renderer");
    if (menu) {
      if (menu.dataset.loungeDuplicateOverflowX === undefined) {
        menu.dataset.loungeDuplicateOverflowX = menu.style.overflowX;
      }
      // Keep YouTube Music's own max-height so a long menu (including future
      // injected items) scrolls vertically. The vertical scrollbar narrows the
      // menu below its items' fixed width, which would otherwise also show a
      // horizontal scrollbar.
      menu.style.overflowX = "hidden";
    }
  };
  let observerTimer = null;
  const scheduleAttach = (delay) => {
    if (observerTimer !== null) {
      return;
    }
    observerTimer = setTimeout(() => {
      observerTimer = null;
      attachMenu();
    }, delay);
  };
  const onDocumentClick = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== "function") {
      return;
    }
    const trigger = target.closest(
      "ytmusic-editable-playlist-detail-header-renderer ytmusic-menu-renderer button, ytmusic-responsive-header-renderer .action-buttons ytmusic-menu-renderer button"
    );
    if (trigger === null) {
      return;
    }
    menuRequestedAt = Date.now();
    scheduleAttach(0);
  };
  doc.addEventListener("click", onDocumentClick, true);
  const onMenuWheel = (event) => {
    if (event.ctrlKey) {
      return;
    }
    const target = event.target;
    if (!target || typeof target.closest !== "function") {
      return;
    }
    const menu = target.closest("ytmusic-menu-popup-renderer");
    if (!menu || !menu.querySelector(".lounge-duplicate-menu-item")) {
      return;
    }
    const unit =
      event.deltaMode === 1
        ? 40
        : event.deltaMode === 2
          ? menu.clientHeight
          : 1;
    menu.scrollTop += event.deltaY * unit;
    event.preventDefault();
    event.stopPropagation();
  };
  globalThis.addEventListener("wheel", onMenuWheel, {
    capture: true,
    passive: false,
  });
  const observer = new MutationObserver(() => {
    scheduleAttach(50);
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  cleanups.push(() => {
    doc.removeEventListener("click", onDocumentClick, true);
    globalThis.removeEventListener("wheel", onMenuWheel, true);
    observer.disconnect();
    if (observerTimer !== null) {
      clearTimeout(observerTimer);
    }
    for (const item of doc.querySelectorAll(".lounge-duplicate-menu-item")) {
      const menu = item.closest("ytmusic-menu-popup-renderer");
      if (menu && menu.dataset.loungeDuplicateOverflowX !== undefined) {
        menu.style.overflowX = menu.dataset.loungeDuplicateOverflowX;
        delete menu.dataset.loungeDuplicateOverflowX;
      }
      item.remove();
    }
  });

  let closeDialog = null;
  if (PAYLOAD !== null) {
    const backdrop = doc.createElement("div");
    backdrop.id = "lounge-duplicate-backdrop";
    const dialog = doc.createElement("section");
    dialog.className = "lounge-duplicate-dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Duplicate songs");

    const head = doc.createElement("div");
    head.className = "lounge-duplicate-head";
    const heading = doc.createElement("h2");
    heading.textContent = PAYLOAD.title || "Duplicate songs";
    const sub = doc.createElement("span");
    sub.className = "lounge-duplicate-sub";
    sub.textContent = typeof PAYLOAD.total === "number" ? PAYLOAD.total + " tracks" : "";
    const closeButton = makeButton("\\u00d7", "lounge-duplicate-close");
    closeButton.setAttribute("aria-label", "Close duplicate songs");
    head.append(heading, sub, closeButton);

    const body = doc.createElement("div");
    body.className = "lounge-duplicate-body";

    const onKeyDown = (event) => {
      if (event.key === "Escape" && closeDialog) {
        closeDialog();
      }
    };
    closeDialog = () => {
      doc.removeEventListener("keydown", onKeyDown);
      backdrop.remove();
    };
    doc.addEventListener("keydown", onKeyDown);
    cleanups.push(() => {
      doc.removeEventListener("keydown", onKeyDown);
      backdrop.remove();
    });
    closeButton.addEventListener("click", () => closeDialog());

    if (PAYLOAD.status) {
      const status = doc.createElement("p");
      status.className = "lounge-duplicate-status";
      status.textContent = PAYLOAD.status;
      body.appendChild(status);
    }

    const hasGroups = PAYLOAD.exact.length > 0 || PAYLOAD.variants.length > 0;
    if (!PAYLOAD.status && !hasGroups) {
      const empty = doc.createElement("p");
      empty.textContent = "No duplicate songs found.";
      body.appendChild(empty);
    }

    const addSection = (title, groups) => {
      if (groups.length === 0) {
        return;
      }
      const section = doc.createElement("div");
      section.className = "lounge-duplicate-section";
      const h3 = doc.createElement("h3");
      h3.textContent = title;
      section.appendChild(h3);
      for (const group of groups) {
        const box = doc.createElement("div");
        box.className = "lounge-duplicate-group";
        const label = doc.createElement("div");
        label.className = "lounge-duplicate-group-label";
        label.textContent = group.label;
        box.appendChild(label);
        for (const entry of group.entries) {
          const row = doc.createElement("label");
          row.className = "lounge-duplicate-row";
          if (PAYLOAD.editable) {
            const checkbox = doc.createElement("input");
            checkbox.type = "checkbox";
            checkbox.setAttribute("data-video-id", entry.videoId);
            if (entry.setVideoId) {
              checkbox.setAttribute("data-set-video-id", entry.setVideoId);
            }
            row.appendChild(checkbox);
          }
          const text = doc.createElement("span");
          const parts = [entry.title, entry.author].filter(Boolean).join(" \\u2014 ");
          const extra = [];
          if (entry.durationText) {
            extra.push(entry.durationText);
          }
          if (entry.index) {
            extra.push("#" + entry.index);
          }
          text.textContent = parts + (extra.length ? " \\u00b7 " + extra.join(" \\u00b7 ") : "");
          row.appendChild(text);
          box.appendChild(row);
        }
        section.appendChild(box);
      }
      body.appendChild(section);
    };
    addSection("Exact matches", PAYLOAD.exact);
    addSection("Variants", PAYLOAD.variants);

    const foot = doc.createElement("div");
    foot.className = "lounge-duplicate-foot";
    if (PAYLOAD.editable && hasGroups) {
      const removeButton = makeButton("Remove selected");
      removeButton.disabled = true;
      const updateEnabled = () => {
        removeButton.disabled = body.querySelectorAll("input[type=checkbox]:checked").length === 0;
      };
      body.addEventListener("change", updateEnabled);
      removeButton.addEventListener("click", () => {
        const checked = Array.from(body.querySelectorAll("input[type=checkbox]:checked"));
        if (checked.length === 0) {
          return;
        }
        const items = checked.map((input) => {
          const item = { videoId: input.getAttribute("data-video-id") };
          const setVideoId = input.getAttribute("data-set-video-id");
          if (setVideoId) {
            item.setVideoId = setVideoId;
          }
          return item;
        });
        const existing = dialog.querySelector(".lounge-duplicate-confirm");
        if (existing) {
          existing.remove();
        }
        const confirm = doc.createElement("div");
        confirm.className = "lounge-duplicate-confirm";
        const message = doc.createElement("p");
        message.textContent = "Remove " + items.length + " track(s) from this playlist? This cannot be undone.";
        const actions = doc.createElement("div");
        actions.className = "lounge-duplicate-confirm-actions";
        const cancel = makeButton("Cancel");
        cancel.addEventListener("click", () => confirm.remove());
        const go = makeButton("Confirm removal", "danger");
        go.addEventListener("click", () => {
          go.disabled = true;
          go.textContent = "Removing\\u2026";
          send("remove", { items: items, playlistId: PAYLOAD.playlistId });
        });
        actions.append(cancel, go);
        confirm.append(message, actions);
        body.appendChild(confirm);
        confirm.scrollIntoView({ block: "nearest" });
      });
      const cancelButton = makeButton("Close");
      cancelButton.addEventListener("click", () => closeDialog());
      foot.append(removeButton, cancelButton);
    } else {
      const close = makeButton("Close");
      close.addEventListener("click", () => closeDialog());
      foot.appendChild(close);
    }

    dialog.append(head, body, foot);
    backdrop.appendChild(dialog);
    doc.body.appendChild(backdrop);
  }

  const teardown = () => {
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch {}
    }
  };
  globalThis[STATE_KEY] = { teardown };
})();`;
};

export const renderDuplicateFinderTeardownScript = (): string => `(() => {
  const key = ${JSON.stringify(DUPLICATE_FINDER_STATE)};
  const state = globalThis[key];
  if (state && typeof state.teardown === "function") {
    state.teardown();
  }
  delete globalThis[key];
})();`;
