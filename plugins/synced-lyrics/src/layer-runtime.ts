/**
 * The in-page lyrics layer: what actually runs in the music page's world.
 *
 * The overlay panel is a `data:` document the plugin fully owns, so it can bind
 * itself to elements it shipped in its own HTML. This layer has no document of
 * its own: it lives in YouTube's page, which means everything here is fenced off
 * from that page.
 *
 * The rules that keep it safe:
 *
 * 1. **It creates its own node and touches no other node.** `<div id="lounge-lyrics">`
 *    plus one `<style data-lounge="lyrics">` are the only nodes it writes, and it
 *    removes both on teardown. The one exception is deliberate and structural:
 *    in `tab` mode the node is a CHILD of YouTube's lyrics tab, and one CSS rule
 *    in the plugin's own stylesheet hides that container's other children while
 *    the listener is reading our lyrics. Nothing of theirs is patched or
 *    rewritten, so removing our two nodes is an exact restore — which is the
 *    property inline `display:none` would not have, because YouTube's own
 *    tab switch rewrites the inline style of exactly those nodes.
 * 2. **The two reads are structure and the media element.** The tab container is
 *    found by selector and its `page-type` attribute says whether the LYRICS tab
 *    is the selected one; `document.querySelector("video").currentTime` is the
 *    sanctioned playback source, which is how the highlight follows the music
 *    without the app pushing a snapshot sixty times a second. Nothing else is
 *    read: no track, no title, no lyrics text, no geometry. The clock is a plain
 *    200ms interval rather than `requestAnimationFrame`, because a music window
 *    is usually in the background and Chromium throttles animation frames to
 *    zero there — the lyrics would freeze on the line that was playing when the
 *    window lost focus.
 * 3. **It renders what it is given.** The payload is finished in the main
 *    process (rows, translations, status, mode), so this script performs no
 *    request and holds no origin: the page's CSP has nothing to say about it.
 * 4. **It is re-runnable.** `installLyricsLayer` is idempotent through
 *    `__loungeLyricsState`: a second injection applies the new payload to the
 *    layer already on screen instead of building a second one, and a layer whose
 *    node the page removed is rebuilt by its own MutationObserver.
 *
 * ## The two surfaces
 *
 * `mode: "tab"` is the default (`display=tab`): the node is appended to
 * YouTube's own tab content container and the layer hides that container's other
 * children instead of hiding itself. The picker row on top switches between our
 * timed rows and YouTube's own text — "YouTube" simply stops hiding theirs — and
 * carries the pop-out button.
 *
 * `mode: "page"` (`display=page`) is the fixed box on the right of the video,
 * unchanged. Tab mode also falls back to it, automatically and once per session,
 * when the LYRICS tab is the selected one but its container cannot be found any
 * more: a YouTube restructure then costs a warning in the console instead of
 * every lyric on screen.
 *
 * Serialisation constraints are the same as `./panel-runtime`: the body is
 * shipped with `Function.prototype.toString` (through `./page`), so it must be
 * self-contained — no imports, no module-scope values, no closures over this
 * module. Types are erased and are therefore free.
 */
import type { LyricsPayload } from "./row-view";

/** The id of the layer's root node, and the only node it looks for. */
export const LYRICS_LAYER_ID = "lounge-lyrics";

/** The id of the layer's `<style>` element, removed with the node. */
export const LYRICS_LAYER_STYLE_ID = "lounge-lyrics-style";

/**
 * The page globals one installed layer leaves behind: its handle (for a re-run),
 * the install guard, the plugin's teardown, and the payload slot the app writes.
 */
export const LYRICS_LAYER_STATE = "__loungeLyricsState";
export const LYRICS_LAYER_INSTALLED = "__loungeLyricsInstalled";
export const LYRICS_LAYER_TEARDOWN = "__loungeLyricsTeardown";
export const LYRICS_LAYER_DATA = "__loungeLyricsData";

/**
 * Which lyrics the layer draws: a timed provider's set (rendered as synced
 * rows) or YouTube's own shelf.
 */
export type LyricsView = "synced" | "youtube";

/** What the picker can be pinned to: one provider, or the shelf. */
export type PickerChoice = "lrclib" | "netease" | "youtube";

/** The pure functions the layer needs, injected by `./page`. */
export interface LayerHooks {
  readonly computeActiveLineIndex: (
    startTimesMs: readonly number[],
    currentTimeMs: number
  ) => number;
  readonly fillLyricRow: (
    row: HTMLElement,
    original: string,
    translation: string | null
  ) => void;
  readonly requestPopout: () => void;
  /** Re-aims the lookup (and the default) at the provider the user picked. */
  readonly requestProvider: (provider: PickerChoice) => void;
}

/** The handle one mounted layer leaves on the page, for re-use and teardown. */
export interface LayerHandle {
  apply: (payload: LyricsPayload, hooks: LayerHooks) => void;
  destroy: () => void;
  hooks: LayerHooks;
  payload: LyricsPayload;
  /** Which provider the picker displays: the source being shown. */
  source: () => PickerChoice;
}

/**
 * Installs the layer, or updates the one already installed.
 *
 * Called once per payload from the main process; every call is a no-op for the
 * DOM when the lyric set has not changed, which is what keeps a store
 * subscription from repainting rows on every playback tick.
 */
export const installLyricsLayer = (
  initial: LyricsPayload,
  initialHooks: LayerHooks
): void => {
  const NODE_SELECTOR = "#lounge-lyrics";
  const STYLE_SELECTOR = "#lounge-lyrics-style";
  const STATE = "__loungeLyricsState";
  const DATA = "__loungeLyricsData";
  const INSTALLED = "__loungeLyricsInstalled";
  const TEARDOWN = "__loungeLyricsTeardown";
  const EMPTY = "";

  // YouTube's tab content container: the element whose children swap with the
  // tab selection, and the one carrying `page-type` while it shows lyrics.
  // Calibrated against the live watch page — `#tab-renderer` today, the tag is
  // the wider net if the id ever goes away.
  const PANE_SELECTOR = "#tab-renderer";
  const PANE_TAG_SELECTOR = "ytmusic-tab-renderer";
  const LYRICS_PAGE_TYPE = "MUSIC_PAGE_TYPE_TRACK_LYRICS";
  /** The watch page's tab buttons, whose label says which tab is selected. */
  const TAB_HEADER_SELECTOR = ".tab-header";
  /** How many clock ticks the lyrics pane may be missing before the fallback. */
  const FALLBACK_TICKS = 15;

  const STYLES_OWN = [
    "#lounge-lyrics{box-sizing:border-box;display:flex;flex-direction:column;",
    "color:#f2f2f5;font:13px/1.45 system-ui,-apple-system,sans-serif;",
    "user-select:none}",
    "#lounge-lyrics .lounge-lyrics-picker{display:flex;align-items:center;",
    "gap:6px;flex:0 0 auto;padding:8px 0}",
    "#lounge-lyrics .lounge-lyrics-provider{appearance:none;cursor:pointer;",
    "border:1px solid rgba(255,255,255,.18);border-radius:999px;",
    "background:rgba(255,255,255,.06);color:inherit;font:inherit;",
    "font-size:11px;padding:3px 8px;max-width:180px}",
    "#lounge-lyrics .lounge-lyrics-provider:focus-visible{",
    "border-color:#f2f2f5;outline:none}",
    "#lounge-lyrics .lounge-lyrics-provider option{background:#17171d;",
    "color:#f2f2f5}",
    "#lounge-lyrics .lounge-lyrics-popout{appearance:none;cursor:pointer;",
    "margin-left:auto;padding:5px 10px;border:0;border-radius:8px;",
    "background:transparent;color:#8a8a99;font:inherit;font-size:17px}",
    "#lounge-lyrics .lounge-lyrics-popout:hover{color:#f2f2f5;",
    "background:rgba(255,255,255,.08)}",
    "#lounge-lyrics .lounge-lyrics-body{display:flex;flex-direction:column;",
    "flex:1 1 auto;min-height:0}",
    "#lounge-lyrics .lounge-lyrics-title{font-size:12px;font-weight:600;",
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    "#lounge-lyrics .lounge-lyrics-subtitle{font-size:11px;color:#8a8a99;",
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    "#lounge-lyrics .lounge-lyrics-lines{flex:1 1 auto;min-height:0;",
    "margin-top:8px;overflow-y:auto;scrollbar-width:thin;",
    "pointer-events:auto}",
    "#lounge-lyrics .line{padding:3px 0;color:#9a9aa8;white-space:pre-wrap;",
    "font-size:var(--lounge-lyrics-font-size,16px);line-height:1.4;",
    "transition:color 120ms ease-out}",
    "#lounge-lyrics .line .lyrics{display:block}",
    "#lounge-lyrics .line .translation{display:block;font-size:.85em;",
    "opacity:.75;font-weight:400}",
    "#lounge-lyrics .line.active{color:#f6f6fa;font-weight:600}",
    "#lounge-lyrics .lounge-lyrics-status{min-height:15px;margin-top:6px;",
    "font-size:11px;color:#7c7c8a}",
  ].join("");

  // The fixed box: a translucent overlay on the right, so the video shows
  // through. `pointer-events:none` on the box and `auto` on the scrollable list
  // means the page stays clickable everywhere the layer is not actually text.
  const STYLES_FIXED = [
    "#lounge-lyrics.lounge-lyrics--fixed{position:fixed;top:76px;right:16px;",
    "width:340px;max-height:70vh;padding:12px 14px;border-radius:14px;",
    "border:1px solid rgba(255,255,255,.08);background:rgba(3,3,3,.85);",
    "z-index:2147483000;overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,.45);",
    "backdrop-filter:blur(8px);pointer-events:none}",
    // The fixed box is not inside a tab, so there is nothing to pick between.
    "#lounge-lyrics.lounge-lyrics--fixed .lounge-lyrics-picker{display:none}",
  ].join("");

  // Inside the lyrics tab: fill the pane, follow its own text colours so the
  // layer reads as part of the page in a light theme too.
  const STYLES_TAB = [
    "#lounge-lyrics.lounge-lyrics--tab{position:relative;width:100%;",
    "height:100%;max-height:100%;padding:0 12px 12px;color:inherit;",
    "background:transparent;pointer-events:auto;overflow:hidden}",
    "#lounge-lyrics.lounge-lyrics--tab .line{color:var(--ytmusic-text-secondary,",
    "#9a9aa8)}",
    "#lounge-lyrics.lounge-lyrics--tab .line.active{color:var(--ytmusic-text-primary,",
    "#f6f6fa)}",
    // Provider "YouTube": YouTube's own text is the one on screen.
    "#lounge-lyrics.lounge-lyrics--tab.lounge-lyrics--yt .lounge-lyrics-body{",
    "display:none}",
  ].join("");

  // Provider "Synced": YouTube's own lyrics shelf steps aside. Scoped to the
  // page-type that means "the LYRICS tab is the selected one", so the queue and
  // the comments are never touched, and removed with our style node, so the
  // restore is exact.
  const STYLES_HIDE_SHELF = [
    `#tab-renderer[page-type="${LYRICS_PAGE_TYPE}"]>:not(#lounge-lyrics),`,
    `ytmusic-tab-renderer[page-type="${LYRICS_PAGE_TYPE}"]>:not(#lounge-lyrics)`,
    "{display:none!important}",
  ].join("");

  // SAFETY: the page globals this script owns are untyped by construction — the
  // script runs in YouTube's world, where nothing declares them. Reading and
  // writing them through one `Record` keeps every access in a single place.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions, anti-slop/no-unsafe-dictionary-type -- SAFETY: see above; the page globals are untyped by construction, so `unknown` values in one `Record` are the deliberately narrowest honest contract.
  const scope = globalThis as unknown as Record<string, unknown>;

  /** The tab content container, whichever of the two names exists. */
  const paneOf = (): HTMLElement | null => {
    const byId = document.querySelector<HTMLElement>(PANE_SELECTOR);
    if (byId !== null) {
      return byId;
    }
    return document.querySelector<HTMLElement>(PANE_TAG_SELECTOR);
  };

  /** Whether the page says the lyrics tab is the selected one. */
  const lyricsTabSelected = (): boolean => {
    for (const tabHeader of document.querySelectorAll(TAB_HEADER_SELECTOR)) {
      if (!/^lyrics$/iu.test((tabHeader.textContent ?? EMPTY).trim())) {
        continue;
      }
      if (tabHeader.getAttribute("aria-selected") === "true") {
        return true;
      }
    }
    return false;
  };

  /** Builds one layer instance and registers it under {@link STATE}. */
  const mount = (first: LyricsPayload, firstHooks: LayerHooks): LayerHandle => {
    const root = document.createElement("div");
    root.id = "lounge-lyrics";

    const picker = document.createElement("div");
    picker.className = "lounge-lyrics-picker";
    const providerSelect = document.createElement("select");
    providerSelect.className = "lounge-lyrics-provider";
    providerSelect.setAttribute("aria-label", "Lyrics source");
    providerSelect.setAttribute("title", "Which lyrics this track shows");
    // The list names lyrics PROVIDERS — the same names the settings field
    // offers, with no "Default" entry: the select's value IS the provider
    // whose lyrics this track shows (the configured default resolves into it,
    // falling back to YouTube Music when nothing was configured).
    const PICKER_OPTIONS = [
      ["lrclib", "LRCLIB"],
      ["netease", "NetEase"],
      ["youtube", "YouTube Music"],
    ] as const;
    for (const [value, label] of PICKER_OPTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      providerSelect.append(option);
    }
    const popoutButton = document.createElement("button");
    popoutButton.className = "lounge-lyrics-popout";
    popoutButton.textContent = "⧉";
    popoutButton.setAttribute("type", "button");
    popoutButton.setAttribute("title", "Pop the lyrics out into a window");
    picker.append(providerSelect);
    picker.append(popoutButton);

    const body = document.createElement("div");
    body.className = "lounge-lyrics-body";

    const header = document.createElement("div");
    const title = document.createElement("div");
    title.className = "lounge-lyrics-title";
    const subtitle = document.createElement("div");
    subtitle.className = "lounge-lyrics-subtitle";
    header.append(title);
    header.append(subtitle);

    const list = document.createElement("div");
    list.className = "lounge-lyrics-lines";

    const status = document.createElement("div");
    status.className = "lounge-lyrics-status";

    body.append(header);
    body.append(list);
    body.append(status);
    root.append(picker);
    root.append(body);

    const style = document.createElement("style");
    style.id = "lounge-lyrics-style";
    style.dataset.lounge = "lyrics";

    document.head.append(style);
    document.body.append(root);

    let rows: HTMLElement[] = [];
    let startTimesMs: number[] = [];
    let activeIndex = -1;
    /** Identity of the lyric set on screen; a change means a rebuild. */
    let fingerprint = "";
    let timed = false;
    /**
     * The provider the user pinned for this track, `null` until they pick.
     * A new track clears it: the picker reads the configured default again.
     */
    let picked: PickerChoice | null = null;
    /** Track the picker choice belongs to; a new track resets it. */
    let trackKey = "";
    /** The surface actually in use, after the anchoring decision. */
    let layout: "tab" | "fixed" = "fixed";
    /** Consecutive ticks the lyrics pane was wanted and not found. */
    let missed = 0;
    /** Whether the automatic fallback was already reported. */
    let warned = false;
    /** What the style node currently holds, so it is rewritten only on change. */
    let styleText = "";
    /** The class the root currently carries, for the same reason. */
    let rootClass = "";
    /** The inline `display` the root carries, so identical writes are skipped. */
    let displayValue: "flex" | "none" | undefined;
    /**
     * The playhead the clock last applied, in milliseconds; `NaN` forces the
     * next {@link applyClock} through. `paintRows` resets it whenever the lyric
     * set is rebuilt, so a rebuilt layer always re-highlights even if the
     * playhead has not moved.
     */
    let lastTimeMs = Number.NaN;
    /** The clock's handle, in a box so `destroy` can read it before it exists. */
    const clock: { timer?: ReturnType<typeof setInterval> } = {};

    const handle: LayerHandle = {
      apply: () => null,
      destroy: () => null,
      hooks: firstHooks,
      payload: first,
      source: () => pickerValueOf(),
    };

    /**
     * Which lyrics are on screen: the user's pinned provider, else the
     * configured default resolved for this track.
     *
     * A pinned timed provider shows its set only when the component's lookup
     * brought one — a provider with no lyrics for this track cannot show
     * anything, so the shelf stands in. The configured default resolves the
     * same way; `auto` is the old rule — timed lyrics are the whole point of
     * the plugin, and a static set is something YouTube shows perfectly well.
     */
    const viewOf = (): LyricsView => {
      if (picked !== null) {
        return picked === "youtube" || !timed ? "youtube" : "synced";
      }
      const { provider } = handle.payload;
      if (provider === "youtube") {
        return "youtube";
      }
      return timed ? "synced" : "youtube";
    };

    /**
     * The picker's displayed value: the provider whose lyrics this track
     * shows. The configured default resolves into it (`auto` falls back to
     * YouTube Music when no timed set exists), and the shelf is `youtube`.
     */
    const pickerValueOf = (): PickerChoice =>
      picked ?? (viewOf() === "youtube" ? "youtube" : handle.payload.source);

    /** Rewrites the style node only when its content actually changed. */
    const applyStyles = (): void => {
      const wantTab = layout === "tab";
      const hideShelf = wantTab && viewOf() === "synced";
      const next = `${STYLES_OWN}${wantTab ? STYLES_TAB : STYLES_FIXED}${
        hideShelf ? STYLES_HIDE_SHELF : EMPTY
      }`;
      if (next !== styleText) {
        styleText = next;
        style.textContent = next;
      }
      // Our rows step aside for YouTube's own text, but only inside the tab:
      // the fixed box has no shelf underneath to fall back to.
      const youtube = wantTab && viewOf() === "youtube";
      const nextClass = [
        wantTab ? "lounge-lyrics--tab" : "lounge-lyrics--fixed",
        youtube ? "lounge-lyrics--yt" : EMPTY,
        "lounge-lyrics",
      ]
        .filter((name) => name !== EMPTY)
        .join(" ");
      if (nextClass !== rootClass) {
        root.className = nextClass;
        rootClass = nextClass;
      }
    };

    /** Restates the select's shown value: the provider being displayed. */
    const applyPicker = (): void => {
      providerSelect.value = pickerValueOf();
    };

    /**
     * Decides where the node lives and which surface it draws, and does it.
     *
     * Runs on every clock tick, so it must be cheap and idempotent: the tab
     * container survives a tab switch but YouTube replaces its children on a
     * track change, and a full page load builds it long after the script runs.
     */
    /** Applies one inline `display`, and only when it actually changes. */
    const setDisplay = (value: "flex" | "none"): void => {
      if (displayValue === value) {
        return;
      }
      displayValue = value;
      root.style.setProperty("display", value);
    };

    const syncLayout = (): void => {
      if (handle.payload.mode !== "tab") {
        layout = "fixed";
        missed = 0;
        if (root.parentElement !== document.body) {
          document.body.append(root);
        }
        setDisplay("flex");
        applyStyles();
        return;
      }

      const pane = paneOf();
      if (
        pane !== null &&
        pane.getAttribute("page-type") === LYRICS_PAGE_TYPE
      ) {
        layout = "tab";
        missed = 0;
        // First child, not appended last: YouTube renders its own shelf into
        // the pane, and a trailing node reads as a picker stuck at the bottom
        // of the tab (and above a shelf the sync rule is supposed to hide).
        // `prepend` also moves an already-adopted node to the front, so a
        // shelf YouTube inserted ahead of us loses the race on the next tick.
        if (root.parentElement !== pane || pane.firstElementChild !== root) {
          pane.prepend(root);
        }
        setDisplay("flex");
        applyStyles();
        return;
      }

      missed += 1;
      if (pane === null && lyricsTabSelected() && missed > FALLBACK_TICKS) {
        // The tab says it is showing lyrics and the container it would show
        // them in is not there: a YouTube restructure, not a slow page.
        layout = "fixed";
        if (root.parentElement !== document.body) {
          document.body.append(root);
        }
        setDisplay("flex");
        applyStyles();
        if (!warned) {
          warned = true;
          console.warn(
            "[lounge-lyrics] lyrics pane not found; using the fixed overlay instead"
          );
        }
        return;
      }

      // Another tab is selected (the container is showing the queue), or the
      // page has not built the watch page yet: the node stays put but hidden.
      layout = "tab";
      setDisplay("none");
      applyStyles();
    };

    /**
     * Moves the highlight and centres the row.
     *
     * Scrolled by setting the list's own `scrollTop` rather than by
     * `scrollIntoView` on the row: that call walks EVERY scrollable ancestor
     * (so it can drag the page around) and its smooth mode is animation-frame
     * based, which Chromium throttles to zero in a background window — exactly
     * the state a music window is usually in.
     */
    const showActive = (index: number): void => {
      if (index === activeIndex) {
        return;
      }
      const previous = rows[activeIndex];
      if (previous !== undefined) {
        previous.classList.remove("active");
      }
      activeIndex = index;
      const next = rows[index];
      if (next === undefined) {
        return;
      }
      next.classList.add("active");
      list.scrollTop = Math.max(
        0,
        next.offsetTop + next.offsetHeight / 2 - list.clientHeight / 2
      );
    };

    const paintRows = (payload: LyricsPayload): void => {
      const { lyrics } = payload;
      const nextRows = lyrics === null ? [] : lyrics.rows;
      // A static set has no timeline, so nothing is ever highlighted; its rows
      // are always at `0`, which is why the kind is part of the fingerprint.
      const nextFingerprint =
        lyrics === null ? "none" : `${lyrics.kind}:${JSON.stringify(nextRows)}`;
      if (nextFingerprint === fingerprint) {
        return;
      }
      fingerprint = nextFingerprint;
      timed = lyrics !== null && lyrics.kind === "timed";
      rows = [];
      startTimesMs = [];
      activeIndex = -1;
      // The old highlight belonged to the old rows: make the next clock read
      // land on the rebuilt list even if the playhead itself has not moved.
      lastTimeMs = Number.NaN;
      list.replaceChildren();
      // A new lyric set starts at its top: the previous track's scroll —
      // often its bottom, where the last line was highlighted — must not
      // survive into the next song.
      list.scrollTop = 0;
      for (const row of nextRows) {
        const element = document.createElement("div");
        element.className = "line";
        handle.hooks.fillLyricRow(element, row.text, row.translation);
        list.append(element);
        rows.push(element);
        startTimesMs.push(row.startTimeMs);
      }
    };

    /**
     * Follows the page's own media element: the one sanctioned read, and the
     * reason the layer needs no pushed position.
     *
     * While the element is paused and the playhead has not moved, nothing can
     * have changed since the last read, so the tick is skipped entirely; a seek
     * while paused moves `currentTime` and still gets through.
     */
    const applyClock = (): void => {
      if (!timed || startTimesMs.length === 0) {
        showActive(-1);
        return;
      }
      const video = document.querySelector<HTMLVideoElement>("video");
      const timeMs =
        video === null ? Number.NaN : Math.round(video.currentTime * 1000);
      if (video?.paused === true && timeMs === lastTimeMs) {
        return;
      }
      lastTimeMs = timeMs;
      showActive(handle.hooks.computeActiveLineIndex(startTimesMs, timeMs));
    };

    providerSelect.addEventListener("change", () => {
      // A choice pins the provider for this track and re-aims the lookup: the
      // component re-fetches the current track from the named provider (and
      // future tracks start there). No "Default" entry exists — the configured
      // default is the picker's own rest value.
      const { value } = providerSelect;
      if (value === "lrclib" || value === "netease" || value === "youtube") {
        picked = value;
        handle.hooks.requestProvider(value);
      }
      applyPicker();
      applyStyles();
    });
    popoutButton.addEventListener("click", () => {
      handle.hooks.requestPopout();
    });

    const apply = (next: LyricsPayload, nextHooks: LayerHooks): void => {
      handle.payload = next;
      handle.hooks = nextHooks;
      const key =
        next.track === null
          ? EMPTY
          : `${next.track.author}\u0000${next.track.title}`;
      if (key !== trackKey) {
        trackKey = key;
        // A new track gets the automatic choice again: the listener's picker
        // answer was about the song that ended.
        picked = null;
      }
      title.textContent =
        next.track === null || next.track.title === EMPTY
          ? "Lounge lyrics"
          : next.track.title;
      subtitle.textContent = next.track === null ? EMPTY : next.track.author;
      list.style.setProperty("--lounge-lyrics-font-size", `${next.fontSize}px`);
      status.textContent = next.status;
      paintRows(next);
      syncLayout();
      applyPicker();
      applyClock();
    };

    // Re-attach: the page replaces body content on navigation, and the layer is
    // not part of the SPA's tree. The callback ignores the mutation records
    // entirely — it only asks whether our own two nodes are still attached,
    // which `isConnected` answers in O(1): a detached node's answer is false
    // exactly the way a `querySelector` miss was.
    const observer = new MutationObserver(() => {
      if (root.isConnected && style.isConnected) {
        return;
      }
      observer.disconnect();
      handle.destroy();
      mount(handle.payload, handle.hooks);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const destroy = (): void => {
      if (clock.timer !== undefined) {
        clearInterval(clock.timer);
      }
      observer.disconnect();
      root.remove();
      style.remove();
      if (scope[STATE] === handle) {
        scope[STATE] = undefined;
        scope[INSTALLED] = false;
      }
    };

    handle.apply = apply;
    handle.destroy = destroy;

    // One interval does both jobs: it follows the video clock, it keeps the node
    // anchored where the current tab wants it, and it picks up a payload another
    // injection wrote to the page global (the poll the design calls for, and the
    // reason a re-injection needs no handshake).
    clock.timer = setInterval(() => {
      const incoming = scope[DATA] as LyricsPayload | undefined;
      if (incoming !== undefined && incoming !== handle.payload) {
        handle.apply(incoming, handle.hooks);
      }
      syncLayout();
      applyClock();
    }, 200);

    scope[STATE] = handle;
    scope[INSTALLED] = true;
    apply(first, firstHooks);
    return handle;
  };

  const previous = scope[STATE] as LayerHandle | undefined;
  if (previous !== undefined && typeof previous.apply === "function") {
    if (document.querySelector(NODE_SELECTOR) !== null) {
      previous.apply(initial, initialHooks);
      return;
    }
    previous.destroy();
  }
  // A node left over from an instance whose handle is gone: start clean rather
  // than adopt a layer this call cannot drive.
  document.querySelector(NODE_SELECTOR)?.remove();
  document.querySelector(STYLE_SELECTOR)?.remove();
  mount(initial, initialHooks);
  scope[TEARDOWN] = () => {
    const current = scope[STATE] as LayerHandle | undefined;
    if (current === undefined) {
      // Nothing is installed any more; still leave no node behind.
      document.querySelector(NODE_SELECTOR)?.remove();
      document.querySelector(STYLE_SELECTOR)?.remove();
      return;
    }
    current.destroy();
  };
};
