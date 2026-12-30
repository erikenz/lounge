// oxlint-disable consistent-function-scoping -- every helper below must stay
// nested inside `installVimEngine`: the function is serialised with
// `Function.prototype.toString` and run in the music page, where a module-scope
// helper would not exist.
/**
 * The page-world engine: the whole vim layer, as ONE self-contained function.
 *
 * `./script` serialises this with `Function.prototype.toString` and the app runs
 * it in the music window's main world through `webContents.executeJavaScript`.
 * Two contracts follow from that:
 *
 * 1. The body may reference only its own parameters, its own locals and browser
 *    globals. Anything imported or module-scoped would be missing in the page;
 *    the hooks parameter is how real module functions get in.
 * 2. It must typecheck against the DOM lib, because that is where it really
 *    runs. `plugins/music/vim-mode/tsconfig.json` enables that lib for exactly this
 *    file.
 *
 * What it may touch is a closed set: its own HUD and hint markers (DOM the
 * engine owns), `element.focus()` and window scrolling. It reads no page state,
 * sends nothing anywhere and never rewrites page content — the plugin has no
 * report channel by design, and everything the app knows about playback still
 * arrives through CDP and `<video>` events.
 *
 * Modes: NORMAL (vim keys), INSERT (focus is in a text field — the engine
 * swallows nothing, only Esc returns), HINT (markers over focusable elements).
 */
import type { KeyMatch } from "./keymap";

/** What the engine reads from plugin config, baked in at install time. */
export interface VimEngineConfig {
  /**
   * What a hint match does to its target.
   *
   * `focus` (default) only moves focus — the next Enter belongs to the user.
   * `click` also presses the element for things that exist to be clicked (links,
   * buttons, `role="button"`), which is what a mouse would do; text fields, selects
   * and textareas are focused and never clicked, because a click into a field is
   * not the action the user asked for.
   */
  readonly hintAction?: "click" | "focus";
  readonly keymap: Readonly<Record<string, string>>;
}

/**
 * The pure functions the engine needs, serialised alongside it by `./script`.
 *
 * Both must stay self-contained for the same reason the engine itself must.
 */
export interface VimEngineHooks {
  readonly hintLabels: (count: number) => readonly string[];
  readonly matchKeySequence: (
    keymap: Readonly<Record<string, string>>,
    buffer: string
  ) => KeyMatch;
}

/** The fixed numbers and selectors the engine runs on, passed in as data. */
export interface VimEngineConstants {
  /** Cap on hint markers per activation. */
  readonly hintLimit: number;
  /** What counts as a hintable element (generic: no site-specific selectors). */
  readonly hintSelector: string;
  /** Scroll step for `j` / `k`, in CSS pixels. */
  readonly scrollStepPx: number;
  /** What `/` may focus: generic text-ish inputs, no site-specific selectors. */
  readonly searchSelector: string;
}

/** The values the plugin installs with; tests read them from here. */
export const VIM_ENGINE_CONSTANTS: VimEngineConstants = {
  hintLimit: 60,
  hintSelector: "a[href], button, input, select, textarea, [tabindex]",
  scrollStepPx: 60,
  searchSelector: 'input[type="search"], input[type="text"], input:not([type])',
};

/**
 * Installs the engine in the world it runs in; idempotent, and replaces nothing.
 *
 * A second call is a no-op: `window.__loungeVimInstalled` is the marker a
 * re-enable, a reload of the injected script or a second window would otherwise
 * turn into a second key listener. The teardown it registers on
 * `window.__loungeVimTeardown` is what the plugin calls on disable.
 */
export const installVimEngine = (
  config: VimEngineConfig,
  hooks: VimEngineHooks,
  constants: VimEngineConstants
): void => {
  interface VimPage extends Window {
    __loungeVimInstalled?: boolean;
    __loungeVimTeardown?: () => void;
  }

  const page = window as VimPage;
  if (page.__loungeVimInstalled === true) {
    return;
  }

  const shell = document.body ?? document.documentElement;
  if (shell === null) {
    // No document to attach to yet; leaving the flag unset keeps the install
    // retryable instead of silently swallowing the next attempt.
    return;
  }

  type PageMode = "normal" | "insert" | "hint";
  interface HintEntry {
    readonly element: HTMLElement;
    readonly label: string;
  }

  const HINTS_ATTRIBUTE = "data-lounge-vim-hints";
  const MARKER_ATTRIBUTE = "data-lounge-vim-marker";
  const HUD_ATTRIBUTE = "data-lounge-vim-hud";

  page.__loungeVimInstalled = true;

  let mode: PageMode = "normal";
  let pending = "";
  let count = "";
  let hintBuffer = "";
  let hintEntries: HintEntry[] = [];
  let markers: HTMLElement[] = [];
  let hintLayer: HTMLElement | null = null;
  let hud: HTMLElement | null = null;
  let hudHidden = false;

  const isEditable = (element: Element | null): boolean => {
    if (element === null) {
      return false;
    }
    const tag = element.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      return true;
    }
    // `isContentEditable` is declared on `HTMLElement`, but the page can hand
    // this a non-HTML node, so the property is read structurally instead of by
    // instance: a plain-object element carries it just as well as a real one.
    return "isContentEditable" in element && element.isContentEditable === true;
  };

  /**
   * Whether a hint match should press the element, not just focus it.
   *
   * The same split Vimium makes (`activateLink`): a text field, a select and a
   * textarea are focused so the user can type into them, and everything that is
   * really a button — a link with an href, a `button`, anything announcing
   * `role="button"` — is clicked the way a mouse would click it.
   */
  const isClickTarget = (element: HTMLElement): boolean => {
    if (isEditable(element)) {
      return false;
    }
    const tag = element.tagName;
    if (tag === "A") {
      return element.hasAttribute("href");
    }
    if (tag === "BUTTON") {
      return true;
    }
    return element.getAttribute("role") === "button";
  };

  const isVisible = (element: Element): boolean => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    // `offsetParent === null` is display:none (or a detached node) — the cheap
    // test the engine can make without reading computed styles.
    if ((element as HTMLElement).offsetParent === null) {
      return false;
    }
    return (
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < window.innerHeight &&
      rect.left < window.innerWidth
    );
  };

  const queryAll = (selector: string): HTMLElement[] => {
    const found: HTMLElement[] = [];
    for (const element of document.querySelectorAll(selector)) {
      found.push(element as HTMLElement);
    }
    return found;
  };

  const renderHud = (): void => {
    if (hud === null) {
      return;
    }
    hud.textContent =
      count === "" ? mode.toUpperCase() : `${mode.toUpperCase()} ${count}`;
    hud.style.display = hudHidden ? "none" : "block";
  };

  const clearHints = (): void => {
    for (const marker of markers) {
      marker.remove();
    }
    markers = [];
    hintEntries = [];
    hintBuffer = "";
    if (hintLayer !== null) {
      hintLayer.remove();
      hintLayer = null;
    }
  };

  const setMode = (next: PageMode): void => {
    mode = next;
    if (next !== "hint") {
      clearHints();
    }
    renderHud();
  };

  /**
   * Swallows one keystroke the engine owns.
   *
   * `preventDefault` stops the browser's own reaction to the key, and the two
   * stop calls keep the keystroke from reaching the page at all. The listener
   * runs in the capture phase on `window`, the first node a keydown visits, so
   * stopping propagation there means no document, body or target listener —
   * capture or bubble — ever sees a key vim mode consumed. That is what keeps
   * YouTube's own shortcuts (`f` fullscreen, `j`/`l` seek, `?` shortcuts, `/`
   * search, digits seeking to a percentage) from firing alongside ours.
   *
   * `stopImmediatePropagation` additionally covers a page listener registered on
   * `window` itself in the same capture phase, which plain `stopPropagation`
   * does not reach. Only ever called for a key the engine handles: an unhandled
   * key is left completely untouched.
   */
  const swallow = (event: KeyboardEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  const amountOf = (): number => {
    if (count === "") {
      return 1;
    }
    const parsed = Math.trunc(Number(count));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  };

  /**
   * Scrolls to an absolute position, instantly.
   *
   * Deliberately not `behavior: "smooth"`: a renderer that is throttled or has
   * no compositor crawls the animation and then abandons it, which left `j`
   * moving 45 px of the 60 asked for and large jumps stopping short — measured
   * live in this app, not assumed. A key that always lands where it says is
   * worth more than an animation that sometimes does not finish.
   */
  const scrollToPosition = (top: number): void => {
    window.scrollTo({ top });
  };

  const scrollByAmount = (delta: number): void => {
    window.scrollBy({ top: delta });
  };

  const focusSearch = (): void => {
    for (const candidate of queryAll(constants.searchSelector)) {
      if (!isVisible(candidate)) {
        continue;
      }
      candidate.focus();
      const field = candidate as HTMLInputElement;
      if (
        typeof field.setSelectionRange === "function" &&
        typeof field.value === "string"
      ) {
        // Caret to the end, so `/` continues an existing query like vim's `/`.
        field.setSelectionRange(field.value.length, field.value.length);
      }
      return;
    }
  };

  const focusableInViewport = (): HTMLElement[] => {
    const found: HTMLElement[] = [];
    const seen = new Set<Element>();
    for (const element of queryAll(constants.hintSelector)) {
      if (seen.has(element) || !isVisible(element)) {
        continue;
      }
      seen.add(element);
      found.push(element);
      if (found.length >= constants.hintLimit) {
        break;
      }
    }
    return found;
  };

  const enterHintMode = (): void => {
    const targets = focusableInViewport();
    clearHints();
    if (targets.length === 0) {
      mode = "normal";
      renderHud();
      return;
    }

    const labels = hooks.hintLabels(targets.length);
    const layer = document.createElement("div");
    layer.setAttribute(HINTS_ATTRIBUTE, "");
    layer.style.position = "fixed";
    layer.style.inset = "0";
    layer.style.pointerEvents = "none";
    layer.style.zIndex = "2147483647";

    hintEntries = [];
    markers = [];
    for (const [index, element] of targets.entries()) {
      const label = labels[index];
      if (label === undefined) {
        break;
      }
      const rect = element.getBoundingClientRect();
      const marker = document.createElement("div");
      marker.setAttribute(MARKER_ATTRIBUTE, "");
      marker.textContent = label;
      marker.style.position = "fixed";
      marker.style.left = `${Math.round(rect.left)}px`;
      marker.style.top = `${Math.round(rect.top)}px`;
      marker.style.padding = "1px 4px";
      marker.style.border = "1px solid #ffe66d";
      marker.style.borderRadius = "3px";
      marker.style.background = "#111114";
      marker.style.color = "#ffe66d";
      marker.style.font = "11px/1.4 ui-monospace, monospace";
      marker.style.zIndex = "2147483647";
      marker.style.pointerEvents = "none";
      layer.append(marker);
      markers.push(marker);
      hintEntries.push({ element, label });
    }

    shell.append(layer);
    hintLayer = layer;
    mode = "hint";
    pending = "";
    hintBuffer = "";
    renderHud();
  };

  /**
   * Activates the element a label points at, then leaves hint mode.
   *
   * A marker can outlive its element: the page re-renders a row, a list item goes
   * away, and the label the user typed now points at a node that is no longer in
   * the document. Vimium re-checks the DOM the same way before it activates; here
   * a detached target is a plain no-op, never an error.
   */
  const activateHint = (element: HTMLElement): void => {
    setMode("normal");
    if (!element.isConnected) {
      return;
    }
    element.focus();
    if (config.hintAction === "click" && isClickTarget(element)) {
      element.click();
    }
  };

  /** Consumes one hint character; returns whether hint mode is still collecting. */
  const acceptHint = (): boolean => {
    const exact = hintEntries.find((entry) => entry.label === hintBuffer);
    if (exact !== undefined) {
      activateHint(exact.element);
      return false;
    }
    if (hintEntries.some((entry) => entry.label.startsWith(hintBuffer))) {
      return true;
    }
    setMode("normal");
    return false;
  };

  const runAction = (action: string): void => {
    const amount = amountOf();
    count = "";
    switch (action) {
      case "scrollDown": {
        scrollByAmount(constants.scrollStepPx * amount);
        break;
      }
      case "scrollUp": {
        scrollByAmount(-constants.scrollStepPx * amount);
        break;
      }
      case "halfPageDown": {
        scrollByAmount(Math.round((window.innerHeight / 2) * amount));
        break;
      }
      case "halfPageUp": {
        scrollByAmount(-Math.round((window.innerHeight / 2) * amount));
        break;
      }
      case "top": {
        scrollToPosition(0);
        break;
      }
      case "bottom": {
        scrollToPosition(shell.scrollHeight);
        break;
      }
      case "focusSearch": {
        focusSearch();
        break;
      }
      case "hints": {
        enterHintMode();
        break;
      }
      default: {
        break;
      }
    }
    renderHud();
  };

  const blurActiveField = (): void => {
    const active = document.activeElement;
    if (active === null || !isEditable(active)) {
      return;
    }
    const field = active as HTMLElement;
    if (typeof field.blur === "function") {
      field.blur();
    }
  };

  /**
   * INSERT mode: swallow nothing; only Esc hands control back.
   *
   * Focus is in a text field, so every key — Esc included — belongs to the field
   * and the page: typing, IME, autofill and the app's own handling all need the
   * untouched event. The engine only observes it to track the mode.
   */
  const handleInsertKey = (key: string): void => {
    if (key === "Escape") {
      blurActiveField();
      setMode("normal");
      return;
    }
    if (mode !== "insert") {
      setMode("insert");
    }
  };

  /**
   * HINT mode: one character per label, Esc cancels, anything else is ignored.
   *
   * A label character and Esc are ours, so both are swallowed — otherwise a
   * typed label would also reach the page (`d` would scroll and `f` would toggle
   * fullscreen while the user is spelling a hint). Modifier-only presses and
   * anything longer than one character fall through untouched.
   */
  const handleHintKey = (event: KeyboardEvent, key: string): void => {
    if (key === "Escape") {
      swallow(event);
      setMode("normal");
      return;
    }
    if (key.length !== 1) {
      return;
    }
    swallow(event);
    hintBuffer += key;
    acceptHint();
    renderHud();
  };

  /**
   * Everything the engine owns once neither a field nor hint mode has the keys.
   *
   * Exactly the keys the engine consumes are swallowed: `?`, a digit of the
   * count prefix, a mapped sequence and its prefix. Everything else — an
   * unmapped key, Esc — passes through untouched, because it belongs to the
   * page (YouTube's Space play/pause, arrows, `m`, `c`, its own Esc).
   */
  const handleNormalKey = (event: KeyboardEvent, key: string): void => {
    if (key === "Escape") {
      pending = "";
      count = "";
      renderHud();
      return;
    }

    if (key === "?") {
      swallow(event);
      hudHidden = !hudHidden;
      renderHud();
      return;
    }

    if (key.length === 1 && key >= "0" && key <= "9") {
      swallow(event);
      count += key;
      renderHud();
      return;
    }

    pending += key;
    const match = hooks.matchKeySequence(config.keymap, pending);
    if (match.kind === "none") {
      // Not ours: leave the keystroke to the page.
      pending = "";
      count = "";
      renderHud();
      return;
    }

    // A prefix (`g` of `gg`) is ours too: swallowing it is what stops the page
    // reacting to the first half of a sequence we are still collecting.
    swallow(event);
    if (match.kind === "prefix") {
      return;
    }
    pending = "";
    runAction(match.action);
  };

  const handleKey = (event: KeyboardEvent): void => {
    const key = typeof event.key === "string" ? event.key : "";
    if (key === "" || key === "Unidentified") {
      return;
    }

    // A chord belongs to the page, the browser or the desktop — Ctrl+J, Alt+Left,
    // Cmd+K — never to the vim layer, which only owns unmodified keys. Vimium
    // filters modifiers the same way (`KeyboardUtils.getKeyChar`). Shift is not
    // filtered: it is how `G` and `?` are typed.
    if (event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }

    if (mode === "insert" || isEditable(document.activeElement)) {
      handleInsertKey(key);
      return;
    }

    if (mode === "hint") {
      handleHintKey(event, key);
      return;
    }

    handleNormalKey(event, key);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // A page listener must never throw: one unexpected DOM state would otherwise
    // break every key on the page, not just this one.
    try {
      handleKey(event);
    } catch (error: unknown) {
      console.warn("[lounge-vim-mode] key ignored", error);
    }
  };

  const onFocusIn = (event: Event): void => {
    if (isEditable(event.target as Element | null)) {
      pending = "";
      setMode("insert");
    }
  };

  const onFocusOut = (): void => {
    if (mode === "insert") {
      setMode("normal");
    }
  };

  const onBlur = (): void => {
    pending = "";
    count = "";
    if (mode === "hint") {
      setMode("normal");
    }
    renderHud();
  };

  const createHud = (): HTMLElement => {
    const element = document.createElement("div");
    element.setAttribute(HUD_ATTRIBUTE, "");
    element.style.position = "fixed";
    element.style.right = "0px";
    element.style.bottom = "0px";
    element.style.padding = "2px 6px";
    element.style.borderRadius = "4px 0 0 0";
    element.style.background = "rgba(17,17,20,.72)";
    element.style.color = "#f2f2f5";
    element.style.font = "10px/1.4 ui-monospace, monospace";
    element.style.letterSpacing = "0.04em";
    element.style.opacity = "0.55";
    element.style.pointerEvents = "none";
    element.style.zIndex = "2147483647";
    return element;
  };

  const teardown = (): void => {
    clearHints();
    if (hud !== null) {
      hud.remove();
      hud = null;
    }
    window.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("focusout", onFocusOut, true);
    window.removeEventListener("blur", onBlur);
    // Falsy, not deleted: the guard checks `=== true`, so a later install is a
    // fresh start rather than a second listener.
    page.__loungeVimInstalled = false;
    page.__loungeVimTeardown = undefined;
  };

  hud = createHud();
  shell.append(hud);
  mode = isEditable(document.activeElement) ? "insert" : "normal";
  renderHud();
  window.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);
  window.addEventListener("blur", onBlur);
  page.__loungeVimTeardown = teardown;
};
