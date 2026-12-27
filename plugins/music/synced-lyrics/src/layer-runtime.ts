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
import type { YoutubeSelectors } from "@lounge/core";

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
  /**
   * The design system's single-select factory, shipped as source beside the
   * hooks (see `./page`): the picker is the same control the settings dialog
   * builds. `undefined` when the page has no registered `ui-combobox`
   * elements — the layer's picker falls back to a native `<select>`.
   */
  readonly createSearchSelect?:
    | typeof import("@lounge/ui").createSearchSelect
    | undefined;
  readonly fillLyricRow: (
    row: HTMLElement,
    original: string,
    translation: string | null
  ) => void;
  /** Re-aims the lookup (and the default) at the provider the user picked. */
  readonly requestProvider: (provider: PickerChoice) => void;
  readonly requestPopout: () => void;
  /**
   * The design system's stylesheet for the factory's controls, or `""` when
   * the factory is absent.
   */
  readonly styles: string;
  /** Shared YouTube page selectors, passed as data for serialisation. */
  readonly selectors: YoutubeSelectors;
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

  const { music, media } = initialHooks.selectors;
  // YouTube's tab content container: the element whose children swap with the
  // tab selection, and the one carrying `page-type` while it shows lyrics.
  // Both names live in the shared selector table; the id wins when present and
  // the tag is the wider net if the id ever goes away.
  const PANE_SELECTOR = music.lyrics.paneSelector;
  const PANE_TAG_SELECTOR = music.lyrics.paneTagSelector;
  const LYRICS_PAGE_TYPE = "MUSIC_PAGE_TYPE_TRACK_LYRICS";
  /** The watch page's tab buttons, whose label says which tab is selected. */
  const TAB_HEADER_SELECTOR = music.lyrics.tabHeaderSelector;
  const TAB_CONTAINER_SELECTOR = music.lyrics.tabContainerSelector;
  const PLAYER_SELECTOR = music.lyrics.playerSelector;
  const VIDEO_SELECTOR = media.video;
  /** How many clock ticks the lyrics pane may be missing before the fallback. */
  const FALLBACK_TICKS = 15;

  const STYLES_OWN = [
    "#lounge-lyrics{box-sizing:border-box;display:flex;flex-direction:column;",
    "color:var(--foreground,#f2f2f5);font:13px/1.45 var(--font-sans,system-ui,-apple-system,sans-serif);",
    "user-select:none}",
    "#lounge-lyrics .lounge-lyrics-picker{display:flex;align-items:center;",
    "gap:6px;flex:0 0 auto;padding:8px 0}",
    "#lounge-lyrics .lounge-lyrics-provider{appearance:none;cursor:pointer;",
    "border:1px solid rgba(255,255,255,.18);border-radius:999px;",
    "background:rgba(255,255,255,.06);color:inherit;font:inherit;",
    "font-size:11px;padding:3px 8px;max-width:180px}",
    "#lounge-lyrics .lounge-lyrics-provider:focus-visible{",
    "border-color:var(--ring,#f2f2f5);outline:none}",
    "#lounge-lyrics .lounge-lyrics-provider option{background:var(--popover,#17171d);",
    "color:var(--foreground,#f2f2f5)}",
    // The design-system combobox, when the runtime installed it: keep the
    // row compact in the narrow tab (the shared styles size the row for the
    // settings dialog's wider column).
    "#lounge-lyrics .lounge-lyrics-provider-ui{flex:0 1 auto;min-width:0}",
    "#lounge-lyrics .lounge-lyrics-provider-ui .lounge-ui-row{flex:0 1 190px;}",
    "#lounge-lyrics .lounge-lyrics-provider-ui input{min-width:0}",
    "#lounge-lyrics .lounge-lyrics-popout{appearance:none;cursor:pointer;",
    "margin-left:auto;padding:5px 10px;border:0;border-radius:8px;",
    "background:transparent;color:var(--muted-foreground,#8a8a99);font:inherit;font-size:17px}",
    "#lounge-lyrics .lounge-lyrics-popout:hover{color:var(--foreground,#f2f2f5);",
    "background:rgba(255,255,255,.08)}",
    "#lounge-lyrics .lounge-lyrics-body{display:flex;flex-direction:column;",
    "flex:1 1 auto;min-height:0}",
    "#lounge-lyrics .lounge-lyrics-title{font-size:12px;font-weight:600;",
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    "#lounge-lyrics .lounge-lyrics-subtitle{font-size:11px;color:var(--muted-foreground,#8a8a99);",
    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    "#lounge-lyrics .lounge-lyrics-lines{flex:1 1 auto;min-height:0;",
    "margin-top:8px;overflow-y:auto;scrollbar-width:thin;",
    "pointer-events:auto}",
    "#lounge-lyrics .line{padding:3px 0;color:var(--muted-foreground,#9a9aa8);white-space:pre-wrap;",
    "font-size:var(--lounge-lyrics-font-size,16px);line-height:1.4;",
    "transition:color 120ms ease-out}",
    "#lounge-lyrics .line .lyrics{display:block}",
    "#lounge-lyrics .line .translation{display:block;font-size:.85em;",
    "opacity:.75;font-weight:400}",
    "#lounge-lyrics .line.active{color:var(--foreground,#f6f6fa);font-weight:600}",
    // The status is the layer's explanation line and sits directly under the
    // provider picker, persistently: an explanation that scrolls away or
    // flickers is an explanation the reader never sees.
    "#lounge-lyrics .lounge-lyrics-status{flex:0 0 auto;min-height:15px;",
    "font-size:11px;color:var(--muted-foreground,#7c7c8a);padding:0 0 2px}",
    // With no rows at all the pane is the empty state's: a title line and a
    // guidance line, centered, at the sizes the page's own empty message
    // uses — an 11px gray float in a 470px pane read as a broken layer.
    "#lounge-lyrics.lounge-lyrics--empty .lounge-lyrics-status{flex:1 1 auto;",
    "display:flex;flex-direction:column;align-items:center;",
    "justify-content:center;gap:8px;padding:0 8px;text-align:center;",
    "font-size:15px;color:var(--ytmusic-text-primary,#f2f2f5)}",
    "#lounge-lyrics .lounge-lyrics-hint{display:none}",
    "#lounge-lyrics.lounge-lyrics--empty .lounge-lyrics-hint{display:block;",
    "font-size:12px;color:var(--ytmusic-text-secondary,#8a8a99);",
    "max-width:280px;line-height:1.5}",
    "#lounge-lyrics.lounge-lyrics--empty .lounge-lyrics-body{display:none}",
  ].join("");

  // The fixed box: a translucent overlay on the right, so the video shows
  // through. `pointer-events:none` on the box and `auto` on the scrollable list
  // means the page stays clickable everywhere the layer is not actually text.
  const STYLES_FIXED = [
    "#lounge-lyrics.lounge-lyrics--fixed{position:fixed;top:76px;right:16px;",
    "width:340px;max-height:70vh;padding:12px 14px;border-radius:14px;",
    "border:1px solid var(--border,rgba(255,255,255,.08));background:rgba(3,3,3,.85);",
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
    // Provider "YouTube": YouTube's own text is the one on screen. Only the
    // title and the rows step aside; the STATUS stays visible, so a tab whose
    // shelf is empty or still loading reads as an explained state (the status
    // says "looking up" or "no synced lyrics") instead of a lone control
    // floating in a blank box.
    "#lounge-lyrics.lounge-lyrics--tab.lounge-lyrics--yt .lounge-lyrics-title,",
    "#lounge-lyrics.lounge-lyrics--tab.lounge-lyrics--yt .lounge-lyrics-lines{",
    "display:none}",
  ].join("");

  // Provider "Synced": YouTube's own lyrics shelf steps aside. Scoped to the
  // page-type that means "the LYRICS tab is the selected one", so the queue and
  // the comments are never touched, and removed with our style node, so the
  // restore is exact.
  const STYLES_HIDE_SHELF = [
    `${PANE_SELECTOR}[page-type="${LYRICS_PAGE_TYPE}"]>:not(#lounge-lyrics),`,
    `${PANE_TAG_SELECTOR}[page-type="${LYRICS_PAGE_TYPE}"]>:not(#lounge-lyrics)`,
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

  /**
   * Keeps the page's Lyrics tab clickable.
   *
   * YouTube disables the tab itself when ITS record has no lyrics (three
   * ways at once: the `disabled` attribute, `aria-disabled`, and inline
   * `pointer-events: none`). Our layer can still answer that track — another
   * provider's set, or the empty state — so a disabled tab locks the listener
   * out of lyrics that exist. Stripping the three is not sticky (YouTube
   * re-disables on every track change), so this runs on the clock tick.
   */
  const enableLyricsTab = (): void => {
    for (const tabHeader of document.querySelectorAll(TAB_HEADER_SELECTOR)) {
      if (!/^lyrics$/iu.test((tabHeader.textContent ?? EMPTY).trim())) {
        continue;
      }
      // The test host's fake nodes have no `closest`; the header IS the tab
      // there, so the walk is a live-DOM affordance only.
      const host =
        typeof tabHeader.closest === "function"
          ? (tabHeader.closest(TAB_CONTAINER_SELECTOR) ?? tabHeader)
          : tabHeader;
      // The inline style is read as the ATTRIBUTE, not the CSSOM: the fake
      // nodes carry no CSSStyleDeclaration, and the declaration list is all
      // this needs either way.
      const inlineStyle = host.getAttribute("style") ?? "";
      const none = /(?:^|;)\s*pointer-events\s*:\s*none/iu;
      const disabled =
        host.hasAttribute("disabled") ||
        host.getAttribute("aria-disabled") === "true" ||
        none.test(inlineStyle);
      if (!disabled) {
        return;
      }
      host.removeAttribute("disabled");
      host.removeAttribute("aria-disabled");
      if (none.test(inlineStyle)) {
        const kept = inlineStyle
          .split(";")
          .filter(
            (declaration) =>
              !/^\s*pointer-events\s*:\s*none/iu.test(declaration)
          )
          .join(";");
        if (kept.trim().length === 0) {
          host.removeAttribute("style");
        } else {
          host.setAttribute("style", kept);
        }
      }
      if ("disabled" in host) {
        (host as { disabled?: boolean }).disabled = false;
      }
      return;
    }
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
    // The picker's closures read the hooks before `handle` exists; the
    // parameter is the same object `handle.hooks` carries.
    const handleHooks = firstHooks;
    const root = document.createElement("div");
    root.id = "lounge-lyrics";

    const picker = document.createElement("div");
    picker.className = "lounge-lyrics-picker";
    // The list names lyrics PROVIDERS — the same names the settings field
    // offers, with no "Default" entry: the control's value IS the provider
    // whose lyrics this track shows (the configured default resolves into it,
    // falling back to YouTube Music when nothing was configured).
    const PICKER_OPTIONS = [
      ["lrclib", "LRCLIB"],
      ["netease", "NetEase"],
      ["youtube", "YouTube Music"],
    ] as const;

    /**
     * The control the listener picks a provider with.
     *
     * The design system's search select — the same control the settings
     * dialog builds — when the page has both halves it needs: the factory
     * (shipped as source with the program, see `./page`) and the registered
     * `ui-combobox` elements (the app's preload registers them in the page's
     * registry; the registry check is what covers hosts without it). The
     * native `<select>` remains the fallback, trading polish, never function.
     */
    const buildPicker = (): {
      readonly element: HTMLElement;
      /** Restates the shown provider without firing the change path. */
      readonly sync: (value: PickerChoice) => void;
    } => {
      // Both halves must exist: the factory (shipped with the hooks) and
      // elements that actually UPGRADE. The upgrade probe — not
      // `customElements.get` — is the honest check: YouTube's page wraps the
      // registry (its custom-elements adapter), and on this page `get`
      // reports nothing for names the app's preload DID register, while a
      // created element still upgrades (verified live). A host without the
      // elements fails the probe and gets the native fallback.
      const comboboxUpgrades =
        typeof customElements !== "undefined" &&
        "items" in document.createElement("ui-combobox");
      if (
        comboboxUpgrades &&
        typeof handleHooks.createSearchSelect === "function"
      ) {
        // Named to avoid shadowing the mount's `handle` (the layer handle the
        // closure below reads hooks from).
        const combobox = handleHooks.createSearchSelect(document, {
          ariaLabel: "Lyrics source",
          placeholder: "Lyrics source",
        });
        combobox.setOptions(
          PICKER_OPTIONS.map(([value, label]) => ({ label, value }))
        );
        // The same contract the native select's change listener implements:
        // a pick pins the provider for this track and re-aims the lookup.
        combobox.onValue((value) => {
          if (
            value === "lrclib" ||
            value === "netease" ||
            value === "youtube"
          ) {
            picked = value;
            handle.hooks.requestProvider(value);
            applyPicker();
            applyStyles();
          }
        });
        combobox.root.classList.add("lounge-lyrics-provider-ui");
        return {
          element: combobox.root,
          sync: (value) => {
            combobox.setValue(value);
          },
        };
      }
      const providerSelect = document.createElement("select");
      providerSelect.className = "lounge-lyrics-provider";
      providerSelect.setAttribute("aria-label", "Lyrics source");
      providerSelect.setAttribute("title", "Which lyrics this track shows");
      for (const [value, label] of PICKER_OPTIONS) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        providerSelect.append(option);
      }
      providerSelect.addEventListener("change", () => {
        const { value } = providerSelect;
        if (value === "lrclib" || value === "netease" || value === "youtube") {
          picked = value;
          handle.hooks.requestProvider(value);
          applyPicker();
          applyStyles();
        }
      });
      return {
        element: providerSelect,
        sync: (value) => {
          providerSelect.value = value;
        },
      };
    };
    const pickerControl = buildPicker();
    const popoutButton = document.createElement("button");
    popoutButton.className = "lounge-lyrics-popout";
    popoutButton.textContent = "⧉";
    popoutButton.setAttribute("type", "button");
    popoutButton.setAttribute("title", "Pop the lyrics out into a window");
    picker.append(pickerControl.element);
    picker.append(popoutButton);
    // The design system's stylesheet, shipped with the hooks: the tokens and
    // popup styles the combobox needs, placed BEFORE the layer's own rules so
    // the layer's narrow-tab sizing overrides win the cascade.
    const runtimeStyles = handleHooks.styles;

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
    // The explanation lives in its own line INSIDE the status block: writing
    // `status.textContent` would wipe every child — the hint died on the
    // first payload exactly that way.
    const statusText = document.createElement("div");
    statusText.className = "lounge-lyrics-status-line";
    const hint = document.createElement("div");
    hint.className = "lounge-lyrics-hint";
    status.append(statusText);
    status.append(hint);

    body.append(header);
    body.append(list);
    // Under the picker, not the bottom: the explanation is what a reader
    // needs BEFORE scrolling the lines, and it must not move as lines do.
    root.append(picker);
    root.append(status);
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
    /** A static set renders as rows too (no highlight, translations only). */
    let staticRows = false;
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
      apply: (): void => undefined,
      destroy: (): void => undefined,
      hooks: firstHooks,
      payload: first,
      source: () => pickerValueOf(),
    };

    /**
     * Which lyrics are on screen: our synced renderer, always.
     *
     * The provider no longer picks the view. Choosing YouTube Music used to
     * step aside for the shelf — but the shelf is the one view that cannot
     * carry our highlight or the translations, and the provider's own record
     * (fetched by `./youtube`, a static set) renders here with the
     * translations applied. A timed set renders synced; a static set renders
     * as rows without a highlight but with translations under every line.
     * The shelf view only stands in when the store holds nothing at all, the
     * same no-lyrics case every provider's empty answer takes.
     */
    const viewOf = (): LyricsView =>
      timed || staticRows ? "synced" : "youtube";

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
      // The tab pane is ours in every view now: rows (timed or static) fill
      // it, and a row-less pane shows our own empty state — YouTube's
      // "Lyrics not available" message underneath would only duplicate it
      // (both were visible, ours mid-pane and theirs at the bottom edge).
      const hideShelf = wantTab;
      const next = `${runtimeStyles}${STYLES_OWN}${
        wantTab ? STYLES_TAB : STYLES_FIXED
      }${hideShelf ? STYLES_HIDE_SHELF : EMPTY}`;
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
        rows.length === 0 ? "lounge-lyrics--empty" : EMPTY,
        "lounge-ui-scope",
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
      pickerControl.sync(pickerValueOf());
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
      staticRows = lyrics !== null && lyrics.kind === "static";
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
     * Follows the playback position: the player's own clock first, the media
     * element as the fallback.
     *
     * The element is not the song clock. During the player's stream swaps — a
     * Song/Video toggle, the preloaded next track sliding into the same
     * element across a track change — the element keeps (or starts) a
     * different upload's timeline while the song is playing: live sessions
     * showed `video.currentTime` at 8:35 of a 535 s stream the player's own
     * bar reported at 1:39. Highlighting from the element walks a foreign
     * timeline and lands past the last line, which is the "stuck at the
     * bottom" a track change produced. `#movie_player.getCurrentTime()`
     * reports the song-relative second the bar shows, which is the timeline
     * the lyric record's `startTimeMs` values live on, so it wins whenever the
     * player exposes it; a test host or a bare page has no player element and
     * falls back to the element's clock.
     *
     * While the playhead has not moved and the element is paused, nothing can
     * have changed since the last read, so the tick is skipped entirely; a
     * seek while paused moves the position and still gets through.
     */
    /** The page's player element, carrying YouTube's own clock methods. */
    interface PlayerElement extends Element {
      getCurrentTime?: () => number;
    }

    const applyClock = (): void => {
      if (!timed || startTimesMs.length === 0) {
        showActive(-1);
        return;
      }
      const video = document.querySelector<HTMLVideoElement>(VIDEO_SELECTOR);
      let timeMs = Number.NaN;
      const player = document.querySelector<PlayerElement>(PLAYER_SELECTOR);
      if (player?.getCurrentTime !== undefined) {
        try {
          const second = player.getCurrentTime();
          if (Number.isFinite(second)) {
            timeMs = Math.round(second * 1000);
          }
        } catch {
          // A player mid-teardown can throw from its own clock; fall through
          // to the element.
        }
      }
      if (Number.isNaN(timeMs) && video !== null) {
        timeMs = Math.round(video.currentTime * 1000);
      }
      if (video?.paused === true && timeMs === lastTimeMs) {
        return;
      }
      lastTimeMs = timeMs;
      showActive(handle.hooks.computeActiveLineIndex(startTimesMs, timeMs));
    };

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
      if (statusText.textContent !== next.status) {
        statusText.textContent = next.status;
      }
      if (hint.textContent !== next.emptyHint) {
        hint.textContent = next.emptyHint;
      }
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
      if (layout === "tab") {
        enableLyricsTab();
      }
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
