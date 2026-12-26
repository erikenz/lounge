// oxlint-disable consistent-function-scoping -- every helper below must stay
// nested inside `installWatchLater`: the function is serialized with
// `Function.prototype.toString` and executed in the page, where a module-scope
// helper or import would not exist.
// oxlint-disable typescript/no-explicit-any -- the page-world bridge and page player are untrusted/legacy structural surfaces read defensively inside the serialized function.
// oxlint-disable eslint/complexity -- the engine is one install/teardown unit; splitting its DOM lifecycle would break self-containment.
// oxlint-disable eslint/max-lines-per-function -- same reason: serialized function body must be self-contained.
// oxlint-disable eslint/max-statements -- same reason.
// oxlint-disable eslint/max-depth -- same reason.
// oxlint-disable eslint/max-params -- same reason.
// oxlint-disable promise/avoid-new -- the session-index retry and page event subscription are timer/callback-shaped DOM surfaces.
// oxlint-disable promise/prefer-await-to-callbacks -- DOM listeners and page bridge callbacks are callback-shaped.
// oxlint-disable typescript/no-unsafe-member-access -- page JSON/DOM surfaces are parsed defensively.
// oxlint-disable typescript/no-unsafe-assignment -- same.
// oxlint-disable typescript/no-unsafe-argument -- same.
// oxlint-disable typescript/no-unsafe-return -- same.
// oxlint-disable typescript/no-unsafe-call -- same.
// oxlint-disable typescript/strict-boolean-expressions -- DOM checked/unchecked idioms.
// oxlint-disable unicorn/prefer-dom-node-dataset -- the page script runs against arbitrary DOM; CSS class/attr access remains explicit.
// oxlint-disable unicorn/prefer-query-selector -- getElementById is not used; class/attr selectors stay explicit.
// oxlint-disable unicorn/no-array-sort -- page helper sorts no arrays; kept for ported fixture code.
// oxlint-disable no-bitwise -- gesture/hover selectors do not use bitwise, but the serialized engine keeps parity with existing DOM helpers.
import type {
  LoungeButtonHandle,
  LoungePageRuntime,
  LoungeSelectHandle,
} from "@lounge/ui";

import type { WatchLaterPageStrings } from "../strings";
import type {
  WatchLaterBucket,
  WatchLaterEntry,
  WatchLaterState,
} from "../types";

export interface WatchLaterEngineConfig {
  readonly dimSaved: boolean;
  readonly enhancePage: boolean;
  readonly savedOpacity: number;
  readonly showHoverButton: boolean;
}

/**
 * Installs the whole Watch Later page UI.
 *
 * The function is self-contained: every helper, selector and string is either
 * nested here or passed in as data. It talks to the main-process plugin only
 * through the preload bridge's generic `plugin-page-request` / `plugin-page-event`
 * channels, and tears itself down completely on disable or re-install.
 */
export const installWatchLater = (
  config: WatchLaterEngineConfig,
  strings: WatchLaterPageStrings
): void => {
  interface PageBridge {
    readonly invoke: (channel: string, payload: unknown) => Promise<unknown>;
    readonly subscribe: (
      channel: string,
      listener: (payload: unknown) => void,
      onError?: (failure: unknown) => void
    ) => () => void;
  }

  interface PageWindow extends Window {
    __loungeWatchLaterTeardown?: () => void;
    readonly loungeUi?: unknown;
  }

  const isPageBridge = (value: unknown): value is PageBridge => {
    if (typeof value !== "object" || value === null) {
      return false;
    }
    return (
      "invoke" in value &&
      typeof value.invoke === "function" &&
      "subscribe" in value &&
      typeof value.subscribe === "function"
    );
  };

  const page = window as PageWindow;
  // SAFETY: the preload injects `window.lounge`; the DOM Window type never declares app globals.
  const pageWindow: { readonly lounge?: unknown; readonly loungeUi?: unknown } =
    window as { readonly lounge?: unknown; readonly loungeUi?: unknown };
  const rawBridge = pageWindow.lounge;
  if (!isPageBridge(rawBridge)) {
    return;
  }
  const bridge = rawBridge;

  const isLoungeUi = (value: unknown): value is LoungePageRuntime => {
    if (typeof value !== "object" || value === null) {
      return false;
    }
    return (
      "createButton" in value &&
      typeof value.createButton === "function" &&
      "createInput" in value &&
      typeof value.createInput === "function" &&
      "createSelect" in value &&
      typeof value.createSelect === "function" &&
      "styles" in value &&
      typeof value.styles === "string"
    );
  };
  const rawUi = pageWindow.loungeUi;
  if (!isLoungeUi(rawUi)) {
    console.warn("[watch-later] Lounge page UI runtime is missing");
    return;
  }
  const ui = rawUi;

  const PLUGIN_ID = "watch-later";
  const BUTTON_CLASS = "lounge-wl-save";
  const SAVE_ROOT_CLASS = "lounge-wl-save-root";
  const HOST_CLASS = "lounge-wl-anchor";
  const FLOATING_LAYER_CLASS = "lounge-wl-floating-layer";
  const FLOATING_BUTTON_CLASS = "lounge-wl-floating";
  const MEDIA_HOVER_CLASS = "lounge-wl-media-hover";
  const SAVED_CLASS = "lounge-wl-dim";
  const SAVED_OPACITY_VARIABLE = "--lounge-wl-dim-opacity";
  const ROW_SELECTOR = [
    "ytd-playlist-video-renderer",
    "ytd-playlist-panel-video-renderer",
    "yt-lockup-view-model",
  ].join(", ");
  const ROW_META_CLASS = "lounge-wl-row-meta";
  const ROW_HIDDEN_CLASS = "lounge-wl-row-hidden";
  const TOOLBAR_HOST_CLASS = "lounge-wl-toolbar-host";
  const OWNED_ATTRIBUTE = "data-lounge-wl-owned";
  const STYLE_ID = "lounge-wl-style";
  const CARD_SELECTOR = [
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-playlist-video-renderer",
    "ytd-playlist-panel-video-renderer",
    "yt-lockup-view-model",
  ].join(", ");
  const THUMBNAIL_HOST_SELECTOR = [
    "ytd-thumbnail",
    "a#thumbnail",
    "yt-thumbnail-view-model",
    "ytThumbnailViewModelHost",
    "a.ytLockupViewModelContentImage",
    "a.yt-lockup-view-model__content-image",
  ].join(", ");
  const MEDIA_SELECTOR = [
    "ytd-thumbnail",
    "yt-thumbnail-view-model",
    "a#thumbnail",
    "#thumbnail",
    "#mouseover-overlay",
    "img",
  ].join(", ");
  const BUTTON_SIZE = 36;
  const BUTTON_LIFT = 36;
  const MIN_MEDIA_WIDTH = 80;
  const MIN_MEDIA_HEIGHT = 45;
  const VIDEO_PATH = "/watch";
  const VIDEO_ID_PATTERN = /(?:^|\/)(?:shorts|embed|live)\/(?<id>[\w-]{11})/u;
  const REFUSAL_HOLD_MS = 1200;
  const PREVIEW_SELECTOR = "ytd-video-preview";
  const SORT_CONTROL_SELECTOR = [
    "yt-sort-filter-sub-menu-renderer",
    "ytd-sort-filter-sub-menu-renderer",
    "#sort-filter-menu",
    "chip-view-model",
  ].join(", ");
  const STYLES = `
.lounge-wl-anchor { position: relative; }
.lounge-wl-save-root { display: contents; }
.lounge-wl-save {
  position: absolute; right: 8px; bottom: 8px; z-index: 2;
  display: flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; padding: 0; border: none; border-radius: 50%;
  background: rgba(0, 0, 0, 0.6); color: #fff; cursor: pointer;
  opacity: 0; transition: opacity 120ms ease, background-color 120ms ease;
}
.lounge-wl-anchor:hover .lounge-wl-save,
.lounge-wl-media-hover .lounge-wl-save,
.lounge-wl-save:focus-visible,
.lounge-wl-save[data-state="saved"],
.lounge-wl-save[data-state="pending"],
.lounge-wl-save[data-state="error"] { opacity: 1; }
.lounge-wl-floating-layer {
  position: absolute; top: 0; left: 0; width: 0; height: 0;
}
.lounge-wl-save.lounge-wl-floating { position: absolute; z-index: 1; opacity: 1; }
:where(.lounge-wl-dim) {
  opacity: var(${SAVED_OPACITY_VARIABLE}, 0.7);
  transition: opacity 120ms ease;
}
.lounge-wl-save:hover { background: rgba(0, 0, 0, 0.8); }
.lounge-wl-save svg { width: 22px; height: 22px; }
.lounge-wl-save[data-state="saved"] { background: rgba(0, 0, 0, 0.75); }
.lounge-wl-save[data-state="error"] { background: rgba(180, 30, 30, 0.85); }
.lounge-wl-spin { animation: lounge-wl-spin 900ms linear infinite; }
@keyframes lounge-wl-spin { to { transform: rotate(360deg); } }
.lounge-wl-toolbar-host { display: block; margin: 8px 0 12px; }
.lounge-wl-toolbar {
  align-items: center; background: rgb(13 13 17 / 0.88);
  border: 1px solid var(--lounge-ui-border, #26262e); border-radius: 10px;
  color: var(--lounge-ui-text, #e7e7ea); display: flex; flex-wrap: wrap;
  font-family: inherit; font-size: 13px; gap: 8px; padding: 10px 12px;
}
.lounge-wl-search { flex: 1 1 220px; min-width: 0; }
.lounge-wl-filter { flex: 0 1 190px; min-width: 150px; }
.lounge-wl-filter ui-select-trigger button { width: 100%; }
.lounge-wl-toolbar-right { align-items: center; display: flex; gap: 8px; margin-left: auto; }
.lounge-wl-status {
  color: var(--lounge-ui-text-dim, #8b8b95); font-size: 12px; white-space: nowrap;
}
.lounge-wl-row-meta {
  align-items: center; color: var(--yt-spec-text-secondary, #aaa); display: flex;
  font-size: 12px; gap: 6px; margin-top: 2px;
}
.lounge-wl-dot {
  background: var(--yt-spec-text-secondary, #aaa); border-radius: 50%;
  height: 6px; width: 6px;
}
.lounge-wl-row-meta[data-bucket="watched"] .lounge-wl-dot { background: #2ba640; }
.lounge-wl-row-meta[data-bucket="in-progress"] .lounge-wl-dot { background: #3ea6ff; }
.lounge-wl-row-hidden { display: none !important; }
`;

  let stopped = false;
  let membership = new Set<string>();
  const pending = new Set<string>();
  const refused = new Set<string>();
  let signedOut = false;
  let markedCard: Element | null = null;
  let observer: MutationObserver | null = null;
  let scanQueued = false;
  let pointerMarkQueued = false;
  let lastPointer = { x: -1, y: -1 };
  let toolbarHost: HTMLElement | null = null;
  let toolbarRoot: HTMLElement | null = null;
  let searchTimer: number | undefined;
  let filterSelect: LoungeSelectHandle | null = null;
  let filterOptionsKey = "";
  let syncButton: LoungeButtonHandle | null = null;
  let statusEl: HTMLElement | null = null;
  let selectedBucket: WatchLaterBucket | "all" = "all";
  let searchText = "";
  let toolbarEntries: WatchLaterEntry[] = [];
  let toolbarState: WatchLaterState | null = null;
  let progressText: string | null = null;
  let toolbarFailure = false;
  let toolbarBusy = false;
  let rowEntries = new Map<string, WatchLaterEntry>();
  let filter: Set<string> | null = null;
  const buttons = new WeakMap<Element, HTMLButtonElement>();
  const buttonRoots = new WeakMap<HTMLButtonElement, HTMLElement>();
  const painted = new WeakMap<
    HTMLButtonElement,
    { label: string; state: string; blocked: boolean }
  >();
  let sessionTimer: ReturnType<typeof setTimeout> | undefined;
  let sessionIndexAttempts = 0;
  let reportedSessionIndex: number | null = null;
  let reportedLoggedIn: boolean | null = null;
  const cleanupFns: (() => void)[] = [];

  const format = (
    template: string,
    values: Record<string, string | number>
  ): string => {
    let result = "";
    let cursor = 0;
    for (const match of template.matchAll(/\{(?<name>[A-Za-z0-9_]+)\}/gu)) {
      const { index } = match;
      const name = match.groups?.name;
      if (name === undefined || index === undefined) {
        continue;
      }
      result += template.slice(cursor, index);
      result += values[name] === undefined ? match[0] : String(values[name]);
      cursor = index + match[0].length;
    }
    return result + template.slice(cursor);
  };

  const isWatchLaterPage = (url = document.location.href): boolean => {
    try {
      const parsed = new URL(url);
      return (
        parsed.pathname === "/playlist" &&
        parsed.searchParams.get("list") === "WL"
      );
    } catch {
      return false;
    }
  };

  const isOwnSurface = (host: Element): boolean =>
    host.closest(`[${OWNED_ATTRIBUTE}]`) !== null;

  // --- bridge requests ----------------------------------------------------

  const invoke = async (method: string, params: unknown): Promise<unknown> => {
    const response = await bridge.invoke("plugin-page-request", {
      method,
      params,
      pluginId: PLUGIN_ID,
    });
    return response;
  };

  // --- button + row helpers ----------------------------------------------

  const findCard = (element: Element): Element | null =>
    element.closest(CARD_SELECTOR);

  const videoIdFromHost = (host: Element): string | undefined => {
    const link =
      host.matches('a[href*="watch"]') || host.matches("a[href*='/shorts/']")
        ? host
        : (host.querySelector('a[href*="watch"]') ??
          host.querySelector("a[href*='/shorts/']") ??
          host.closest('a[href*="watch"]'));

    const href = link?.getAttribute("href");
    if (href) {
      try {
        const url = new URL(href, document.location.origin);
        if (url.pathname === VIDEO_PATH) {
          return url.searchParams.get("v") ?? undefined;
        }
        const matched = VIDEO_ID_PATTERN.exec(url.pathname)?.groups?.id;
        if (matched !== undefined) {
          return matched;
        }
      } catch {
        // fall through to the attributes below
      }
    }

    for (const attribute of ["data-video-id", "video-id", "href"]) {
      const value =
        host.getAttribute(attribute) ??
        host.closest<HTMLElement>("[data-video-id]")?.dataset.videoId;
      if (value !== undefined && /^[\w-]{11}$/u.test(value)) {
        return value;
      }
    }
    return undefined;
  };

  const mediaBoxOf = (
    card: Element
  ): { box: DOMRect; element: Element } | undefined => {
    for (const candidate of card.querySelectorAll(MEDIA_SELECTOR)) {
      const box = candidate.getBoundingClientRect();
      if (box.width >= MIN_MEDIA_WIDTH && box.height >= MIN_MEDIA_HEIGHT) {
        return { box, element: candidate };
      }
    }
    return undefined;
  };

  const cardUnderPoint = (x: number, y: number): Element | null => {
    for (const element of document.elementsFromPoint(x, y)) {
      const card = element.closest(`.${HOST_CLASS}`);
      if (card === null) {
        continue;
      }
      const media = mediaBoxOf(card);
      if (media === undefined) {
        continue;
      }
      const { box } = media;
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
        return card;
      }
    }
    return null;
  };

  const floatingLayer = (): HTMLElement => {
    const placed = document.querySelector<HTMLElement>(
      `.${FLOATING_LAYER_CLASS}`
    );
    if (placed !== null) {
      return placed;
    }
    const layer = document.createElement("div");
    layer.className = FLOATING_LAYER_CLASS;
    document.body.append(layer);
    return layer;
  };

  const rootOfButton = (button: HTMLButtonElement): HTMLElement =>
    buttonRoots.get(button) ?? button;

  const keepButtonVisible = (
    button: HTMLButtonElement,
    host: Element,
    floating: boolean
  ): HTMLElement | null => {
    const control = rootOfButton(button);
    if (floating) {
      const layer = floatingLayer();
      if (control.parentElement !== layer) {
        button.classList.add(FLOATING_BUTTON_CLASS);
        layer.append(control);
      }
      return layer;
    }
    if (control.parentElement !== host) {
      button.classList.remove(FLOATING_BUTTON_CLASS);
      host.append(control);
    }
    return null;
  };

  const previewCovers = (card: Element): boolean => {
    const preview = document.querySelector(PREVIEW_SELECTOR);
    if (preview === null) {
      return false;
    }
    const box = preview.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
      return false;
    }
    const cardBox = card.getBoundingClientRect();
    return (
      box.left < cardBox.right &&
      box.right > cardBox.left &&
      box.top < cardBox.bottom &&
      box.bottom > cardBox.top
    );
  };

  const alignButton = (button: HTMLButtonElement, host: Element): void => {
    const floating =
      host.classList.contains(MEDIA_HOVER_CLASS) && previewCovers(host);
    const layer = keepButtonVisible(button, host, floating);
    const media = mediaBoxOf(host);
    if (media === undefined) {
      return;
    }
    const { box } = media;
    if (floating && layer !== null) {
      const origin = layer.getBoundingClientRect();
      button.style.left = `${Math.round(box.right - origin.left) - 8 - BUTTON_SIZE}px`;
      button.style.top = `${Math.round(box.bottom - origin.top) - BUTTON_LIFT - BUTTON_SIZE}px`;
      button.style.right = "";
      button.style.bottom = "";
      return;
    }
    const hostRect = host.getBoundingClientRect();
    button.style.left = "";
    button.style.top = "";
    button.style.right = `${Math.max(4, Math.round(hostRect.right - box.right) + 8)}px`;
    button.style.bottom = `${Math.max(4, Math.round(hostRect.bottom - box.bottom) + BUTTON_LIFT)}px`;
  };

  const buttonStateOf = (flags: {
    refused: boolean;
    pending: boolean;
    saved: boolean;
  }): "saved" | "unsaved" | "pending" | "error" => {
    if (flags.refused) {
      return "error";
    }
    if (flags.pending) {
      return "pending";
    }
    return flags.saved ? "saved" : "unsaved";
  };

  const iconElement = (name: "saved" | "unsaved" | "pending"): SVGElement => {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    if (name === "saved") {
      const path = document.createElementNS(namespace, "path");
      path.setAttribute("fill", "currentColor");
      path.setAttribute("fill-rule", "evenodd");
      path.setAttribute("clip-rule", "evenodd");
      path.setAttribute(
        "d",
        "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm-.9 4.2v5.4l4.4 2.5.9-1.5-3.5-2V7.2Z"
      );
      svg.append(path);
      return svg;
    }
    if (name === "pending") {
      svg.setAttribute("class", "lounge-wl-spin");
      const path = document.createElementNS(namespace, "path");
      path.setAttribute("fill", "currentColor");
      path.setAttribute("d", "M12 4V2A10 10 0 0 0 2 12h2a8 8 0 0 1 8-8z");
      svg.append(path);
      return svg;
    }
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-width", "1.7");
    const circle = document.createElementNS(namespace, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "8.5");
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", "M12 7.3v4.9l3.4 2");
    svg.append(circle, path);
    return svg;
  };

  const paintButton = (button: HTMLButtonElement): void => {
    const videoId = button.dataset.videoId ?? "";
    const isSaved = membership.has(videoId);
    const state = buttonStateOf({
      pending: pending.has(videoId),
      refused: refused.has(videoId),
      saved: isSaved,
    });
    const blocked = signedOut;
    const failed = format(
      isSaved ? strings.button.removeFailed : strings.button.saveFailed,
      {}
    );
    let label = strings.button.save;
    if (blocked) {
      label = strings.button.signedOut;
    } else if (state === "saved") {
      label = strings.button.remove;
    } else if (state === "error") {
      label = failed;
    }
    const last = painted.get(button);
    if (
      last !== undefined &&
      last.state === state &&
      last.label === label &&
      last.blocked === blocked
    ) {
      return;
    }
    painted.set(button, { blocked, label, state });
    button.dataset.state = state;
    button.disabled = blocked;
    const root = buttonRoots.get(button);
    if (root !== undefined) {
      if (blocked) {
        root.setAttribute("disabled", "");
      } else if (typeof root.removeAttribute === "function") {
        root.removeAttribute("disabled");
      }
    }
    button.replaceChildren(iconElement(state === "error" ? "unsaved" : state));
    button.setAttribute("aria-label", label);
    button.title = label;
    button.setAttribute("aria-pressed", String(state === "saved"));
  };

  const createSaveButton = (
    videoId: string,
    onToggle: (button: HTMLButtonElement) => void
  ): { readonly button: HTMLButtonElement; readonly root: HTMLElement } => {
    const { button, root } = ui.createButton(document, {
      ariaLabel: strings.button.save,
    });
    root.className = SAVE_ROOT_CLASS;
    button.className = BUTTON_CLASS;
    button.dataset.videoId = videoId;
    buttonRoots.set(button, root);
    for (const eventName of ["mousedown", "pointerdown", "auxclick"] as const) {
      button.addEventListener(eventName, (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
    }
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onToggle(button);
    });
    return { button, root };
  };

  const repaint = (): void => {
    for (const button of document.querySelectorAll<HTMLButtonElement>(
      `.${BUTTON_CLASS}`
    )) {
      paintButton(button);
    }
  };

  const toggle = async (button: HTMLButtonElement): Promise<void> => {
    const { videoId } = button.dataset;
    if (videoId === undefined || videoId === "" || pending.has(videoId)) {
      return;
    }
    const wasSaved = membership.has(videoId);
    pending.add(videoId);
    refused.delete(videoId);
    if (wasSaved) {
      membership.delete(videoId);
    } else {
      membership.add(videoId);
    }
    repaint();
    try {
      const result = (await invoke(wasSaved ? "remove" : "add", {
        videoId,
      })) as { ok?: boolean; error?: string; inWatchLater?: boolean };
      if (result?.ok !== true) {
        throw new Error(result?.error ?? "failed");
      }
      if (typeof result.inWatchLater === "boolean") {
        if (result.inWatchLater) {
          membership.add(videoId);
        } else {
          membership.delete(videoId);
        }
      }
      applyDims();
    } catch {
      if (wasSaved) {
        membership.add(videoId);
      } else {
        membership.delete(videoId);
      }
      refused.add(videoId);
      window.setTimeout(() => {
        refused.delete(videoId);
        repaint();
      }, REFUSAL_HOLD_MS);
    } finally {
      pending.delete(videoId);
      repaint();
    }
  };

  // --- rows + toolbar -----------------------------------------------------

  const videoIdFromRow = (row: Element): string | undefined => {
    const link =
      row.querySelector('a[href*="/watch?v="]') ??
      row.querySelector('a[href*="/shorts/"]');
    const href = link?.getAttribute("href");
    if (href === null || href === undefined) {
      return undefined;
    }
    try {
      const parsed = new URL(href, document.location.origin);
      return parsed.searchParams.get("v") ?? parsed.pathname.split("/").at(-1);
    } catch {
      return undefined;
    }
  };

  const metaHost = (row: Element): Element =>
    row.querySelector("#meta") ??
    row.querySelector("#details") ??
    row.querySelector("#content") ??
    row;

  const formatDate = (iso: string): string => {
    const [date] = iso.split("T");
    const [year, month, day] = date.split("-");
    return year !== undefined && month !== undefined && day !== undefined
      ? `${year}/${month}/${day}`
      : date;
  };

  const bucketText = (entry: WatchLaterEntry): string => {
    if (entry.bucket === "in-progress") {
      return strings.row.inProgress;
    }
    return entry.bucket === "watched"
      ? strings.row.watched
      : strings.row.unwatched;
  };

  const enhanceRow = (
    row: Element,
    entry: WatchLaterEntry | undefined
  ): void => {
    if (entry === undefined) {
      return;
    }
    const host = metaHost(row);
    let meta = row.querySelector<HTMLElement>(`.${ROW_META_CLASS}`);
    if (meta === null) {
      meta = document.createElement("div");
      meta.className = ROW_META_CLASS;
      const dot = document.createElement("span");
      dot.className = "lounge-wl-dot";
      const text = document.createElement("span");
      text.className = "lounge-wl-meta-text";
      meta.append(dot, text);
      host.append(meta);
    }
    const percent = Math.round(entry.ratio * 100);
    const parts = [bucketText(entry)];
    if (percent > 0) {
      parts.push(format(strings.row.percent, { percent }));
    }
    if (entry.savedAt !== undefined) {
      parts.push(
        format(strings.row.saved, { date: formatDate(entry.savedAt) })
      );
    }
    if (meta.dataset.bucket !== entry.bucket) {
      meta.dataset.bucket = entry.bucket;
    }
    if (meta.title !== strings.row.title) {
      meta.title = strings.row.title;
    }
    const text = meta.querySelector(".lounge-wl-meta-text");
    if (text !== null && text.textContent !== parts.join(" · ")) {
      text.textContent = parts.join(" · ");
    }
  };

  const applyRowVisibility = (
    row: Element,
    list: Set<string> | null
  ): boolean => {
    const videoId = videoIdFromRow(row);
    const shown = list === null || (videoId !== undefined && list.has(videoId));
    row.classList.toggle(ROW_HIDDEN_CLASS, !shown);
    return shown;
  };

  const applyRows = (): void => {
    const onWatchLater = isWatchLaterPage();
    for (const row of document.querySelectorAll(ROW_SELECTOR)) {
      if (!onWatchLater) {
        row.classList.remove(ROW_HIDDEN_CLASS);
        row.querySelector(`.${ROW_META_CLASS}`)?.remove();
        continue;
      }
      const videoId = videoIdFromRow(row);
      const visible = applyRowVisibility(row, filter);
      if (visible && videoId !== undefined) {
        enhanceRow(row, rowEntries.get(videoId));
      }
    }
  };

  const visibleSortControl = (): Element | undefined => {
    for (const candidate of document.querySelectorAll(SORT_CONTROL_SELECTOR)) {
      const box = candidate.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        return candidate;
      }
    }
    return undefined;
  };

  const toolbarInsertionPoint = ():
    | { before: Element | null; parent: Element }
    | undefined => {
    const chip = visibleSortControl();
    const header = chip?.closest("#header");
    if (header?.parentElement !== null && header?.parentElement !== undefined) {
      return { before: header, parent: header.parentElement };
    }
    if (chip?.parentElement !== null && chip?.parentElement !== undefined) {
      return { before: chip, parent: chip.parentElement };
    }
    const list = document.querySelector("ytd-playlist-video-list-renderer");
    if (list === null) {
      return undefined;
    }
    return getComputedStyle(list).flexDirection.startsWith("column")
      ? { before: list.firstElementChild, parent: list }
      : { before: list, parent: list.parentElement ?? list };
  };

  const toolbarNeedsMoving = (
    host: Element,
    point: { before: Element | null; parent: Element }
  ): boolean => {
    if (host.parentElement !== point.parent) {
      return true;
    }
    return point.before === null
      ? host !== point.parent.lastElementChild
      : host.nextElementSibling !== point.before;
  };

  const renderToolbar = (): void => {
    if (toolbarRoot === null) {
      return;
    }
    const state = toolbarState;
    const entries = toolbarEntries;
    const counts = {
      all: entries.length,
      inProgress: entries.filter((entry) => entry.bucket === "in-progress")
        .length,
      unwatched: entries.filter((entry) => entry.bucket === "unwatched").length,
      watched: entries.filter((entry) => entry.bucket === "watched").length,
    };
    const labels: Record<WatchLaterBucket | "all", string> = {
      all: format(strings.filter.all, { count: counts.all }),
      "in-progress": `${strings.filter.inProgress} (${counts.inProgress})`,
      unwatched: `${strings.filter.unwatched} (${counts.unwatched})`,
      watched: `${strings.filter.watched} (${counts.watched})`,
    };
    if (filterSelect !== null) {
      const options = (
        ["all", "in-progress", "watched", "unwatched"] as const
      ).map((value) => ({ label: labels[value], value }));
      const optionKey = JSON.stringify(options);
      if (optionKey !== filterOptionsKey) {
        filterOptionsKey = optionKey;
        filterSelect.setOptions(options);
      }
      if (filterSelect.getValue() !== selectedBucket) {
        filterSelect.setValue(selectedBucket);
      }
    }
    if (syncButton !== null) {
      let label = strings.sync.now;
      if (toolbarBusy || state?.syncing === true) {
        label =
          state?.syncReason === "reconcile" || state?.syncReason === "repair"
            ? strings.sync.reconciling
            : strings.sync.running;
      }
      syncButton.button.textContent = label;
      syncButton.setDisabled(
        toolbarBusy || (state?.syncing ?? false) || (state?.needsAuth ?? false)
      );
    }
    if (statusEl !== null) {
      let text: string;
      if (state?.needsAuth === true) {
        text = strings.status.signedOut;
      } else if (toolbarFailure) {
        text = strings.status.failed;
      } else if (progressText === null) {
        const lastError = state?.lastSync?.error;
        if (lastError === "empty page") {
          text = strings.status.emptyPage;
        } else if (lastError === undefined) {
          const mirrored = state?.totalEntries ?? 0;
          const total = state?.expectedTotal;
          text =
            total !== undefined && total > mirrored
              ? format(strings.status.mirroredOf, { items: mirrored, total })
              : format(strings.status.mirrored, { count: mirrored });
        } else {
          text = format(strings.status.lastError, { error: lastError });
        }
      } else {
        text = progressText;
      }
      if (statusEl.textContent !== text) {
        statusEl.textContent = text;
      }
    }
  };

  const applyToolbarFilter = (): void => {
    const entries = toolbarEntries;
    const hasFilter = selectedBucket !== "all" || searchText.trim() !== "";
    const visible = entries
      .filter(
        (entry) => selectedBucket === "all" || entry.bucket === selectedBucket
      )
      .map((entry) => entry.videoId);
    filter = hasFilter ? new Set(visible) : null;
    rowEntries = new Map(entries.map((entry) => [entry.videoId, entry]));
    applyRows();
    renderToolbar();
  };

  const refreshToolbar = async (): Promise<void> => {
    try {
      const query: { limit: number; search?: string } = { limit: 5000 };
      const trimmedSearch = searchText.trim();
      if (trimmedSearch !== "") {
        query.search = trimmedSearch;
      }
      const [rawState, rawEntries] = await Promise.all([
        invoke("state", {}),
        invoke("query", query),
      ]);
      toolbarState = rawState as WatchLaterState;
      toolbarEntries = Array.isArray(rawEntries)
        ? (rawEntries as WatchLaterEntry[])
        : [];
      const wasSignedOut = signedOut;
      signedOut = toolbarState.needsAuth;
      if (wasSignedOut !== signedOut) {
        repaint();
      }
      toolbarFailure = false;
      if (!toolbarState.syncing) {
        progressText = null;
      }
      applyToolbarFilter();
    } catch {
      toolbarFailure = true;
      renderToolbar();
    }
  };

  const scheduleToolbarRefresh = (delay: number): void => {
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
    }
    searchTimer = window.setTimeout(() => {
      searchTimer = undefined;
      void refreshToolbar();
    }, delay);
  };

  const runSync = async (): Promise<void> => {
    toolbarBusy = true;
    renderToolbar();
    try {
      toolbarState = (await invoke("sync", {})) as WatchLaterState;
      await refreshToolbar();
    } catch {
      toolbarFailure = true;
    } finally {
      toolbarBusy = false;
      progressText = null;
      renderToolbar();
    }
  };

  const buildToolbar = (): void => {
    if (toolbarHost === null) {
      return;
    }
    if (toolbarRoot !== null) {
      return;
    }
    const root = document.createElement("div");
    root.className = "lounge-wl-toolbar";

    const search = ui.createInput(document, {
      ariaLabel: strings.search.label,
      clearLabel: strings.search.clear,
      placeholder: strings.search.placeholder,
      type: "search",
    });
    search.root.className = "lounge-wl-search";
    search.setValue(searchText);
    search.onValue((value) => {
      searchText = value;
      scheduleToolbarRefresh(250);
    });

    const filterControl = ui.createSelect(document, {
      ariaLabel: strings.filter.label,
      placeholder: strings.filter.label,
    });
    filterControl.root.className = "lounge-wl-filter";
    filterSelect = filterControl;
    filterControl.onValue((value) => {
      if (
        (value === "all" ||
          value === "in-progress" ||
          value === "watched" ||
          value === "unwatched") &&
        value !== selectedBucket
      ) {
        selectedBucket = value;
        applyToolbarFilter();
      }
    });

    const right = document.createElement("div");
    right.className = "lounge-wl-toolbar-right";
    const sync = ui.createButton(document, { label: strings.sync.now });
    sync.root.className = "lounge-wl-sync";
    sync.onAction((event) => {
      event.detail.waitUntil(runSync());
    });
    const status = document.createElement("span");
    status.className = "lounge-wl-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    right.append(sync.root, status);

    root.append(search.root, filterControl.root, right);
    toolbarRoot = root;
    syncButton = sync;
    statusEl = status;
    filterOptionsKey = "";
    toolbarHost.append(root);
    renderToolbar();
    void refreshToolbar();
  };

  const mountToolbar = (): void => {
    if (!config.enhancePage || !isWatchLaterPage()) {
      toolbarHost?.remove();
      toolbarHost = null;
      toolbarRoot = null;
      filterSelect = null;
      filterOptionsKey = "";
      syncButton = null;
      statusEl = null;
      rowEntries = new Map();
      filter = null;
      applyRows();
      return;
    }
    const point = toolbarInsertionPoint();
    if (point === undefined) {
      return;
    }
    const placed = toolbarHost;
    if (placed?.isConnected === true) {
      if (toolbarNeedsMoving(placed, point)) {
        point.parent.insertBefore(placed, point.before);
      }
      buildToolbar();
      return;
    }
    const host = document.createElement("div");
    host.className = TOOLBAR_HOST_CLASS;
    host.setAttribute(OWNED_ATTRIBUTE, "1");
    toolbarHost = host;
    point.parent.insertBefore(host, point.before);
    buildToolbar();
  };

  // --- dimming + scanning -------------------------------------------------

  const applyDimOpacity = (): void => {
    document.documentElement.style.setProperty(
      SAVED_OPACITY_VARIABLE,
      String(config.savedOpacity)
    );
  };

  const applyDims = (): void => {
    const dim = config.dimSaved;
    const onOwnList = config.enhancePage && isWatchLaterPage();
    for (const card of document.querySelectorAll(CARD_SELECTOR)) {
      const videoId = videoIdFromHost(card);
      const saved = videoId !== undefined && membership.has(videoId);
      card.classList.toggle(SAVED_CLASS, dim && !onOwnList && saved);
    }
  };

  const markCard = (card: Element | null): void => {
    if (card !== markedCard) {
      const previous = markedCard;
      markedCard?.classList.remove(MEDIA_HOVER_CLASS);
      markedCard = card;
      card?.classList.add(MEDIA_HOVER_CLASS);
      if (previous !== null) {
        const previousButton =
          buttons.get(previous) ??
          previous.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`);
        if (previousButton !== null) {
          alignButton(previousButton, previous);
        }
      }
    }
    if (card !== null) {
      const button =
        buttons.get(card) ??
        card.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`);
      if (button !== null) {
        alignButton(button, card);
      }
    }
  };

  const queuePointerMark = (): void => {
    if (pointerMarkQueued) {
      return;
    }
    pointerMarkQueued = true;
    requestAnimationFrame(() => {
      pointerMarkQueued = false;
      const { x, y } = lastPointer;
      markCard(x < 0 ? null : cardUnderPoint(x, y));
    });
  };

  const scan = (): void => {
    if (markedCard !== null && !markedCard.isConnected) {
      markCard(null);
    }
    if (config.enhancePage) {
      mountToolbar();
    }
    applyRows();
    applyDims();
    if (!config.showHoverButton || (config.enhancePage && isWatchLaterPage())) {
      markCard(null);
      return;
    }
    for (const host of document.querySelectorAll(THUMBNAIL_HOST_SELECTOR)) {
      if (!host.matches(THUMBNAIL_HOST_SELECTOR)) {
        continue;
      }
      const card = findCard(host) ?? host;
      const videoId = videoIdFromHost(card);
      if (
        videoId === undefined ||
        card.closest(`.${HOST_CLASS}`) !== null ||
        isOwnSurface(card)
      ) {
        continue;
      }
      const existing =
        buttons.get(card) ??
        card.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`);
      if (existing !== null && existing !== undefined) {
        alignButton(existing, card);
        paintButton(existing);
        continue;
      }
      card.classList.add(HOST_CLASS);
      const { button, root } = createSaveButton(videoId, (clicked) => {
        void toggle(clicked);
      });
      buttons.set(card, button);
      card.append(root);
      alignButton(button, card);
      paintButton(button);
      card.addEventListener(
        "mouseenter",
        () => {
          alignButton(button, card);
        },
        { passive: true }
      );
    }
    queuePointerMark();
  };

  const queueScan = (): void => {
    if (scanQueued || stopped) {
      return;
    }
    scanQueued = true;
    requestAnimationFrame(() => {
      scanQueued = false;
      if (!stopped) {
        scan();
      }
    });
  };

  // --- session reporting --------------------------------------------------

  const scheduleSessionReport = (): void => {
    if (stopped || sessionIndexAttempts >= 40) {
      return;
    }
    sessionIndexAttempts += 1;
    sessionTimer = setTimeout(() => {
      reportSessionIndex();
    }, 500);
  };

  const reportSessionIndex = (): void => {
    if (stopped) {
      return;
    }
    // SAFETY: YouTube publishes `ytcfg` on the page window; the DOM Window type never declares page globals.
    const ytcfgWindow: { readonly ytcfg?: unknown } = window as {
      readonly ytcfg?: unknown;
    };
    const candidate = ytcfgWindow.ytcfg;
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      !("get" in candidate) ||
      typeof candidate.get !== "function"
    ) {
      scheduleSessionReport();
      return;
    }
    const getter = candidate.get;
    const rawIndex: unknown = getter.call(candidate, "SESSION_INDEX");
    const loggedIn: unknown = getter.call(candidate, "LOGGED_IN");
    if (typeof loggedIn !== "boolean") {
      scheduleSessionReport();
      return;
    }
    const rawNumber = Number(rawIndex ?? Number.NaN);
    const report = {
      index: Number.isFinite(rawNumber) ? rawNumber : null,
      loggedIn,
    };
    if (
      report.index === reportedSessionIndex &&
      loggedIn === reportedLoggedIn
    ) {
      return;
    }
    const send = async (): Promise<void> => {
      try {
        await invoke("session-index", report);
        reportedSessionIndex = report.index;
        reportedLoggedIn = loggedIn;
        sessionIndexAttempts = 0;
      } catch {
        scheduleSessionReport();
      }
    };
    void send();
  };

  // --- lifecycle ----------------------------------------------------------

  const hydrate = async (): Promise<void> => {
    try {
      const ids = await invoke("membership", {});
      if (Array.isArray(ids)) {
        membership = new Set(
          ids.filter((id): id is string => typeof id === "string")
        );
        repaint();
        applyDims();
      }
    } catch {
      // No session yet or plugin still starting: buttons stay unsaved.
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    lastPointer = { x: event.clientX, y: event.clientY };
    queuePointerMark();
  };

  const onPointerGone = (event: PointerEvent): void => {
    if (event.relatedTarget !== null) {
      return;
    }
    lastPointer = { x: -1, y: -1 };
    markCard(null);
  };

  const onScroll = (): void => {
    queuePointerMark();
  };

  const onShortcut = (event: KeyboardEvent): void => {
    if (
      event.key.toLowerCase() !== "w" ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const { target } = event;
    if (
      !(target instanceof HTMLElement) ||
      target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target.closest("[contenteditable=''], [contenteditable='true']") !== null
    ) {
      return;
    }
    if (signedOut) {
      return;
    }
    const card = markedCard;
    const button =
      card === null
        ? null
        : (buttons.get(card) ??
          card.querySelector<HTMLButtonElement>(`.${BUTTON_CLASS}`));
    if (button !== null && button !== undefined) {
      void toggle(button);
    }
  };

  const onResize = (): void => {
    for (const button of document.querySelectorAll<HTMLButtonElement>(
      `.${BUTTON_CLASS}`
    )) {
      const host = button.closest(`.${HOST_CLASS}`);
      if (host !== null) {
        alignButton(button, host);
      }
    }
    queuePointerMark();
  };

  const onNavigate = (): void => {
    reportSessionIndex();
    mountToolbar();
    applyRows();
    queueScan();
  };

  const onPageEvent = (message: unknown): void => {
    if (typeof message !== "object" || message === null) {
      return;
    }
    const record = message as {
      event?: string;
      payload?: unknown;
      pluginId?: string;
    };
    if (record.pluginId !== PLUGIN_ID) {
      return;
    }
    if (record.event === "state-changed") {
      const state = record.payload as WatchLaterState | undefined;
      if (state !== undefined) {
        const wasSignedOut = signedOut;
        signedOut = state.needsAuth;
        if (wasSignedOut !== signedOut) {
          repaint();
        }
        toolbarState = state;
        void hydrate();
        if (toolbarRoot === null) {
          renderToolbar();
        } else {
          void refreshToolbar();
        }
      }
      return;
    }
    if (record.event === "sync-progress") {
      const progress = record.payload as
        | { items?: number; pages?: number; totalItems?: number }
        | undefined;
      if (progress !== undefined) {
        progressText = format(strings.sync.progress, {
          items: progress.items ?? 0,
          pages: progress.pages ?? 0,
          total: progress.totalItems ?? "?",
        });
        renderToolbar();
      }
    }
  };

  // Install DOM styles and listeners.
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `${STYLES}\n${ui.styles}`;
  (document.head ?? document.documentElement).append(style);

  applyDimOpacity();

  const unsubscribeEvents = bridge.subscribe(
    "plugin-page-event",
    onPageEvent,
    () => {
      // A rejected push is not fatal to the page UI.
    }
  );
  cleanupFns.push(unsubscribeEvents);

  observer = new MutationObserver(() => {
    queueScan();
  });
  observer.observe(document.body ?? document.documentElement, {
    childList: true,
    subtree: true,
  });

  window.addEventListener("resize", onResize, { passive: true });
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerout", onPointerGone, { passive: true });
  document.addEventListener("scroll", onScroll, {
    capture: true,
    passive: true,
  });
  document.addEventListener("keydown", onShortcut);
  document.addEventListener("yt-navigate-finish", onNavigate);

  reportSessionIndex();
  void hydrate();
  mountToolbar();
  applyDims();
  queueScan();

  page.__loungeWatchLaterTeardown = () => {
    if (stopped) {
      return;
    }
    stopped = true;
    if (searchTimer !== undefined) {
      window.clearTimeout(searchTimer);
      searchTimer = undefined;
    }
    if (sessionTimer !== undefined) {
      clearTimeout(sessionTimer);
      sessionTimer = undefined;
    }
    for (const cleanup of cleanupFns.splice(0)) {
      try {
        cleanup();
      } catch {
        // Already gone.
      }
    }
    window.removeEventListener("resize", onResize);
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerout", onPointerGone);
    document.removeEventListener("scroll", onScroll, true);
    document.removeEventListener("keydown", onShortcut);
    document.removeEventListener("yt-navigate-finish", onNavigate);
    observer?.disconnect();
    observer = null;
    markCard(null);
    toolbarHost?.remove();
    toolbarHost = null;
    toolbarRoot = null;
    filterSelect = null;
    filterOptionsKey = "";
    syncButton = null;
    statusEl = null;
    rowEntries = new Map();
    filter = null;
    for (const card of document.querySelectorAll(`.${SAVED_CLASS}`)) {
      card.classList.remove(SAVED_CLASS);
    }
    document.documentElement.style.removeProperty(SAVED_OPACITY_VARIABLE);
    for (const row of document.querySelectorAll(ROW_SELECTOR)) {
      row.classList.remove(ROW_HIDDEN_CLASS);
      row.querySelector(`.${ROW_META_CLASS}`)?.remove();
    }
    for (const root of document.querySelectorAll(`.${SAVE_ROOT_CLASS}`)) {
      root.remove();
    }
    for (const button of document.querySelectorAll(`.${BUTTON_CLASS}`)) {
      button.remove();
    }
    for (const layer of document.querySelectorAll(`.${FLOATING_LAYER_CLASS}`)) {
      layer.remove();
    }
    for (const host of document.querySelectorAll(`.${HOST_CLASS}`)) {
      host.classList.remove(HOST_CLASS);
    }
    style.remove();
    page.__loungeWatchLaterTeardown = undefined;
  };
};
