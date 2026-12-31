/**
 * The page-world half of `country-charts`.
 *
 * `./script` serialises `installCountryCharts` with `Function.prototype.toString`
 * and runs it in the music page's main world, so its body may reference only its
 * parameters, its own locals and browser globals. The serialised program ships
 * the Lounge select factory and the explore selectors in as hooks.
 */
import type { ChartCountryOption, JsonValue } from "@lounge/core";

export interface ShelfPayload {
  readonly items?: readonly JsonValue[];
  readonly playlistId?: string;
  readonly unavailableMessage?: string;
}

export interface CountryChartsPayload {
  readonly country: string;
  readonly options: readonly ChartCountryOption[];
  readonly topSongs?: ShelfPayload;
  readonly trending?: ShelfPayload;
}

export interface CountryChartsSelectHandle {
  readonly root: HTMLElement;
  readonly getValue: () => string | null;
  readonly onValue: (handler: (value: string | null) => void) => () => void;
  readonly setOptions: (options: readonly ChartCountryOption[]) => void;
  readonly setValue: (value: string | null) => void;
}

export interface CountryChartsSelectors {
  readonly events: {
    readonly navigateFinish: string;
  };
  readonly explore: {
    readonly shelfSelector: string;
    readonly headerSelector: string;
    readonly headerButtonGroupSelector: string;
    readonly headerTitleSelector: string;
    readonly moreContentButtonSelector: string;
  };
}

export interface CountryChartsHooks {
  readonly createSelect: (
    document: Document,
    options: {
      readonly ariaLabel: string;
      readonly placeholder?: string;
    }
  ) => CountryChartsSelectHandle;
  readonly selectors: CountryChartsSelectors;
}

interface PageBridge {
  readonly invoke?: (channel: string, payload: unknown) => unknown;
}

interface PageState {
  readonly teardown?: () => void;
}

interface PageGlobals {
  readonly lounge?: PageBridge;
  __loungeCountryCharts?: PageState;
}

interface PromiseLikeWithCatch {
  readonly catch?: (onRejected: () => null) => unknown;
}

type ShelfKind = "top-songs" | "trending";
type JsonObject = Record<string, JsonValue | undefined>;

// oxlint-disable consistent-function-scoping -- every helper below must stay
// nested inside `installCountryCharts`: the function is serialised with
// `Function.prototype.toString` and run in the music page, where a module-scope
// helper would not exist.
export const installCountryCharts = (
  payload: CountryChartsPayload,
  hooks: CountryChartsHooks
): void => {
  const DEFAULT_OPTION = "__default__";
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the page world carries Lounge's preload bridge and this plugin's private state; neither is declared by the DOM's Window type.
  const globals = globalThis as unknown as PageGlobals;
  const before = globals.__loungeCountryCharts;
  if (before !== undefined && typeof before.teardown === "function") {
    before.teardown();
  }

  const doc = document;
  const { selectors } = hooks;
  const selector = selectors.explore;
  const { body } = doc;
  if (body === null || body === undefined) {
    return;
  }

  const isObject = (value: unknown): value is JsonObject =>
    typeof value === "object" && value !== null && !Array.isArray(value);

  const asRecord = (value: unknown): JsonObject | null =>
    isObject(value) ? value : null;

  const textOf = (value: unknown): string => {
    if (typeof value === "string") {
      return value;
    }
    const record = asRecord(value);
    if (record === null) {
      return "";
    }
    if (typeof record.simpleText === "string") {
      return record.simpleText;
    }
    if (!Array.isArray(record.runs)) {
      return "";
    }
    let text = "";
    for (const run of record.runs) {
      const runRecord = asRecord(run);
      if (runRecord !== null && typeof runRecord.text === "string") {
        text += runRecord.text;
      }
    }
    return text;
  };

  const cloneJson = <T>(value: T): T => structuredClone(value);

  const headerDataOf = (
    shelf: HTMLElement & { readonly data?: unknown }
  ): JsonObject | null => {
    const data = asRecord(shelf.data);
    if (data === null) {
      return null;
    }
    const header = asRecord(data.header);
    if (header === null) {
      return null;
    }
    return asRecord(header.musicCarouselShelfBasicHeaderRenderer);
  };

  const titleOf = (
    shelf: HTMLElement & { readonly data?: unknown }
  ): string => {
    const header = headerDataOf(shelf);
    const title = header === null ? "" : textOf(header.title);
    if (title.trim().length > 0) {
      return title.trim();
    }
    const domTitle = shelf.querySelector(selector.headerTitleSelector);
    return domTitle === null || domTitle.textContent === null
      ? ""
      : domTitle.textContent.trim();
  };

  const kindOf = (
    shelf: HTMLElement & { readonly data?: unknown }
  ): ShelfKind | null => {
    const title = titleOf(shelf).toLowerCase();
    if (title === "top songs" || title.startsWith("top songs ")) {
      return "top-songs";
    }
    if (title === "trending" || title.startsWith("trending ")) {
      return "trending";
    }
    return null;
  };

  const style = doc.createElement("style");
  style.id = "lounge-country-charts-style";
  style.textContent = [
    ".lounge-country-select-host{display:inline-flex;align-items:center;margin-right:8px;max-width:240px}",
    ".lounge-country-select{display:block;width:100%}",
    ".lounge-country-select-host ui-select-value{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".lounge-country-empty{max-width:var(--ytmusic-content-width,100%);margin:8px auto 24px;padding:12px 0;color:var(--muted-foreground,#aaa);font-size:14px;line-height:1.4}",
    "ytmusic-carousel-shelf-renderer:has(.lounge-country-empty) ytmusic-carousel{display:none}",
  ].join("\n");
  doc.head.append(style);

  const applied = new Map<HTMLElement, { readonly original: unknown }>();
  const selects = new Map<HTMLElement, CountryChartsSelectHandle>();
  const options: ChartCountryOption[] = [
    { label: "Default (your region)", value: DEFAULT_OPTION },
    ...payload.options.filter((option) => option.value !== DEFAULT_OPTION),
  ];
  const selectedValue =
    payload.country.length > 0 ? payload.country : DEFAULT_OPTION;
  let pendingSelection: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const sendCountry = (country: string): void => {
    const invoke = globals.lounge?.invoke;
    if (typeof invoke !== "function") {
      return;
    }
    try {
      const answer = invoke("plugin-command", {
        action: "select-country",
        pluginId: "country-charts",
        value: country,
      });
      if (answer !== null && typeof answer === "object" && "catch" in answer) {
        const catcher = answer as PromiseLikeWithCatch;
        if (typeof catcher.catch === "function") {
          void catcher.catch(() => null);
        }
      }
    } catch {
      // A missing or rejecting bridge leaves the selection for the next click.
    }
  };

  const setEndpointPlaylist = (
    header: JsonObject,
    playlistId: string
  ): void => {
    const browseId = playlistId.startsWith("VL")
      ? playlistId
      : `VL${playlistId}`;
    const title = asRecord(header.title);
    const runs = title === null || !Array.isArray(title.runs) ? [] : title.runs;
    for (const run of runs) {
      const runRecord = asRecord(run);
      if (runRecord === null) {
        continue;
      }
      const endpoint = asRecord(runRecord.navigationEndpoint);
      const browse =
        endpoint === null ? null : asRecord(endpoint.browseEndpoint);
      if (browse !== null) {
        browse.browseId = browseId;
      } else if (endpoint === null) {
        runRecord.navigationEndpoint = {
          browseEndpoint: {
            browseEndpointContextSupportedConfigs: {
              browseEndpointContextMusicConfig: {
                pageType: "MUSIC_PAGE_TYPE_PLAYLIST",
              },
            },
            browseId,
          },
        };
      } else {
        endpoint.browseEndpoint = { browseId };
      }
    }
    const more = asRecord(header.moreContentButton);
    const button = asRecord(more?.buttonRenderer);
    const navigation = asRecord(button?.navigationEndpoint);
    const browse = asRecord(navigation?.browseEndpoint);
    if (browse !== null) {
      browse.browseId = browseId;
    }
  };

  const clearEndpointLinks = (header: JsonObject): void => {
    const title = asRecord(header.title);
    const runs = title === null || !Array.isArray(title.runs) ? [] : title.runs;
    for (const run of runs) {
      const runRecord = asRecord(run);
      if (runRecord !== null) {
        delete runRecord.navigationEndpoint;
      }
    }
    delete header.moreContentButton;
  };

  const setMoreVisible = (shelf: HTMLElement, visible: boolean): void => {
    const header = shelf.querySelector(selector.headerSelector);
    const more =
      header === null
        ? null
        : header.querySelector<HTMLElement>(selector.moreContentButtonSelector);
    if (more !== null) {
      more.hidden = !visible;
    }
  };

  const showUnavailable = (shelf: HTMLElement, message: string): void => {
    for (const old of shelf.querySelectorAll(".lounge-country-empty")) {
      old.remove();
    }
    const note = doc.createElement("div");
    note.className = "lounge-country-empty";
    note.textContent = message;
    const shell = shelf.querySelector(".ytmusic-shelf") ?? shelf;
    shell.append(note);
  };

  const applyShelf = (
    shelf: HTMLElement & { data?: unknown },
    kind: ShelfKind,
    shelfPayload: ShelfPayload | undefined
  ): void => {
    if (payload.country.length === 0 || applied.has(shelf)) {
      return;
    }
    const original = shelf.data;
    const cloned = cloneJson(original);
    const base = asRecord(cloned);
    if (base === null) {
      return;
    }
    const headerScope = asRecord(base.header);
    if (headerScope === null) {
      return;
    }
    const header = asRecord(headerScope.musicCarouselShelfBasicHeaderRenderer);
    if (header === null) {
      return;
    }
    applied.set(shelf, { original });
    const items =
      shelfPayload !== undefined && Array.isArray(shelfPayload.items)
        ? shelfPayload.items
        : [];
    if (items.length > 0) {
      base.contents = items;
      if (
        shelfPayload !== undefined &&
        typeof shelfPayload.playlistId === "string" &&
        shelfPayload.playlistId.length > 0
      ) {
        setEndpointPlaylist(header, shelfPayload.playlistId);
      }
      shelf.data = base;
      setMoreVisible(shelf, true);
      return;
    }
    base.contents = [];
    clearEndpointLinks(header);
    shelf.data = base;
    setMoreVisible(shelf, false);
    const fallback =
      kind === "top-songs"
        ? "Top songs not available for this country."
        : "Trending not available for this country.";
    const message =
      shelfPayload !== undefined &&
      typeof shelfPayload.unavailableMessage === "string" &&
      shelfPayload.unavailableMessage.length > 0
        ? shelfPayload.unavailableMessage
        : fallback;
    showUnavailable(shelf, message);
  };

  const onSelect = (value: string | null): void => {
    if (value === null) {
      return;
    }
    pendingSelection = value;
    for (const entry of selects.values()) {
      if (entry.getValue() !== value) {
        entry.setValue(value);
      }
    }
    sendCountry(value === DEFAULT_OPTION ? "" : value);
  };

  const ensureSelect = (
    shelf: HTMLElement & { readonly data?: unknown },
    kind: ShelfKind
  ): void => {
    const header = shelf.querySelector(selector.headerSelector);
    if (header === null) {
      return;
    }
    for (const [host, handle] of selects) {
      if (!host.isConnected) {
        selects.delete(host);
        continue;
      }
      if (handle.getValue() !== (pendingSelection ?? selectedValue)) {
        handle.setValue(pendingSelection ?? selectedValue);
      }
    }
    let host = header.querySelector<HTMLElement>(".lounge-country-select-host");
    const more = header.querySelector(selector.moreContentButtonSelector);
    const group =
      header.querySelector(selector.headerButtonGroupSelector) ?? header;
    if (host !== null) {
      const parent = more?.parentElement ?? group;
      if (
        more !== null &&
        (host.parentElement !== parent || host.nextElementSibling !== more)
      ) {
        more.before(host);
      }
      if (selects.has(host)) {
        return;
      }
      host.remove();
      host = null;
    }
    host = doc.createElement("div");
    host.className = "lounge-country-select-host lounge-ui-scope";
    host.dataset.loungeCountrySelect = kind;
    const handle = hooks.createSelect(doc, { ariaLabel: "Chart country" });
    handle.root.classList.add("lounge-country-select");
    handle.setOptions(options);
    handle.setValue(pendingSelection ?? selectedValue);
    handle.onValue(onSelect);
    host.append(handle.root);
    const parent = more?.parentElement ?? group;
    if (more === null) {
      parent.append(host);
    } else {
      more.before(host);
    }
    selects.set(host, handle);
  };

  const scan = (): void => {
    if (disposed) {
      return;
    }
    for (const [shelf] of applied) {
      if (!shelf.isConnected) {
        applied.delete(shelf);
      }
    }
    for (const shelf of doc.querySelectorAll<
      HTMLElement & { readonly data?: unknown }
    >(selector.shelfSelector)) {
      const kind = kindOf(shelf);
      if (kind === null) {
        continue;
      }
      if (payload.country.length > 0) {
        const shelfPayload =
          kind === "top-songs" ? payload.topSongs : payload.trending;
        applyShelf(shelf, kind, shelfPayload);
      }
      ensureSelect(shelf, kind);
    }
  };

  const scheduleScan = (): void => {
    if (disposed || timer !== null) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      scan();
    }, 50);
  };

  const observer = new MutationObserver(scheduleScan);
  observer.observe(body, { childList: true, subtree: true });
  doc.addEventListener(selectors.events.navigateFinish, scheduleScan);

  const teardown = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (timer !== null) {
      clearTimeout(timer);
    }
    observer.disconnect();
    doc.removeEventListener(selectors.events.navigateFinish, scheduleScan);
    for (const [shelf, entry] of applied) {
      if (entry.original !== undefined) {
        (shelf as HTMLElement & { data?: unknown }).data = entry.original;
      }
      setMoreVisible(shelf, true);
      for (const note of shelf.querySelectorAll(".lounge-country-empty")) {
        note.remove();
      }
    }
    applied.clear();
    for (const node of doc.querySelectorAll(
      ".lounge-country-select-host, .lounge-country-empty"
    )) {
      node.remove();
    }
    selects.clear();
    style.remove();
    delete globals.__loungeCountryCharts;
  };

  globals.__loungeCountryCharts = { teardown };

  scan();
};
