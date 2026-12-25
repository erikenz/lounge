/**
 * A fake music page for exercising the in-page lyrics layer.
 *
 * `./page` ships the layer as serialised source, so the only honest test is to
 * run that exact source against a stand-in for the document — not to re-import
 * `./layer-runtime` and call it with a mocked DOM inside the same module graph.
 * This harness is a hand-rolled page with exactly what the layer touches: its
 * own node tree, `querySelector`/`querySelectorAll`, one `<video>`, a
 * `MutationObserver`, `setInterval` and a `console`.
 *
 * The watch page is built the way YouTube builds it (`mountWatchPage`): a tab
 * bar whose buttons carry `aria-selected`, and one tab content container
 * (`#tab-renderer`) that swaps its children per tab and carries `page-type`
 * while the LYRICS tab is the selected one. A page without that skeleton is the
 * "no lyrics pane" case, which is what the fallback exists for.
 *
 * Running the script is also what proves it is self-contained: a reference to a
 * module-scope value would throw here the way it would throw in YouTube's world.
 * The layer reads and writes its page globals through `globalThis`, so the sandbox
 * object itself is that global — `harness.global(name)` is what the page would
 * show in a devtools console.
 */
import { Script } from "node:vm";

export interface FakeClassList {
  readonly add: (name: string) => void;
  readonly contains: (name: string) => boolean;
  readonly remove: (name: string) => void;
}

/** The slice of `CSSStyleDeclaration` the layer uses. */
interface FakeStyle {
  readonly get: (name: string) => string | undefined;
  readonly setProperty: (name: string, value: string) => void;
  /** How many inline-style writes the node has taken, any property. */
  readonly writes: () => number;
}

export interface FakeNode {
  /**
   * The design system combobox's choice list, present on a fake
   * `ui-combobox` node exactly when the fake page says its elements upgrade —
   * the capability the layer's picker probe reads (`"items" in` the created
   * node). Mirrors the real registered element, whose factory owns `items`.
   */
  items?: string[];
  readonly addEventListener: (type: string, handler: () => void) => void;
  /** Attribute map: `page-type`, `aria-selected`, `aria-pressed`, `title`, … */
  readonly attributes: Map<string, string>;
  readonly children: FakeNode[];
  readonly classList: FakeClassList;
  className: string;
  /** Visible height of a scroll container, as the layout would report it. */
  clientHeight: number;
  readonly dataset: Record<string, string>;
  /** Fires every listener registered for `type`. */
  /**
   * Fires every listener registered for `type`. `event` is optional and
   * forwarded verbatim: the design system's combobox reads
   * `event.detail.value` off its change events, and the runtime-picker test
   * is the one caller that needs it.
   */
  readonly fire: (type: string, event?: unknown) => void;
  /**
   * The DOM's attachment state: connected when the parent chain reaches one of
   * the document's root nodes (`body`, `head`), detached the moment a test
   * removes the node or its ancestor — the same answer a real node gives.
   */
  readonly isConnected: boolean;
  readonly getAttribute: (name: string) => string | null;
  readonly hasAttribute: (name: string) => boolean;
  id: string;
  /** Rendered height of one row; `20` unless a test says otherwise. */
  offsetHeight: number;
  /** Position inside the offset parent, from the row's index and height. */
  readonly offsetTop: number;
  parent: FakeNode | null;
  /** The DOM's own alias for `parent`, which the layer uses for anchoring. */
  readonly parentElement: FakeNode | null;
  readonly removeAttribute: (name: string) => void;
  /** How far the scroll container is scrolled. */
  scrollTop: number;
  readonly style: FakeStyle;
  readonly tagName: string;
  textContent: string;
  /** The live value of a form control, as a native `<select>` exposes it. */
  value: string;
  readonly append: (child: FakeNode) => void;
  /** The DOM's prepend: moves the child to the front, like `append` moves it. */
  readonly prepend: (child: FakeNode) => void;
  readonly remove: () => void;
  readonly replaceChildren: () => void;
  readonly scrollIntoView: () => void;
  readonly setAttribute: (name: string, value: string) => void;
}

const createNode = (
  tagName: string,
  /**
   * `body` and `head` are the harness's document roots. A `ui-combobox` node
   * carries `items` when the fake page says its elements upgrade — the
   * capability the layer's picker probe reads.
   */
  isDocumentRoot = false,
  upgradesCombobox = false
): FakeNode => {
  const classes = new Set<string>();
  const children: FakeNode[] = [];
  const properties = new Map<string, string>();
  let styleWrites = 0;
  const attributes = new Map<string, string>();
  const listeners = new Map<string, (() => void)[]>();

  const node: FakeNode = {
    addEventListener: (type, handler) => {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    },
    append: (child) => {
      // Appending MOVES a node in the DOM; a fake that left it in its old parent
      // would let a double-anchored layer look like two nodes.
      const previous = child.parent;
      if (previous !== null && previous !== node) {
        const index = previous.children.indexOf(child);
        if (index !== -1) {
          previous.children.splice(index, 1);
        }
      }
      children.push(child);
      child.parent = node;
    },
    prepend: (child) => {
      // Same move semantics as `append`, at the front: the layer's first-child
      // anchoring exercises this on every pane re-anchor.
      const previous = child.parent;
      if (previous !== null && previous !== node) {
        const index = previous.children.indexOf(child);
        if (index !== -1) {
          previous.children.splice(index, 1);
        }
      }
      const current = children.indexOf(child);
      if (current !== -1) {
        children.splice(current, 1);
      }
      children.unshift(child);
      child.parent = node;
    },
    attributes,
    children,
    classList: {
      add: (name) => {
        classes.add(name);
        node.className = [...classes].join(" ");
      },
      contains: (name) => classes.has(name),
      remove: (name) => {
        classes.delete(name);
        node.className = [...classes].join(" ");
      },
    },
    clientHeight: 60,
    // `className` is defined below as an accessor over `classes`; the empty
    // string here is only what TypeScript reads before `defineProperty` runs.
    className: "",
    dataset: {},
    fire: (type, event) => {
      for (const handler of listeners.get(type) ?? []) {
        (handler as (seen: unknown) => void)(event);
      }
    },
    getAttribute: (name) => attributes.get(name) ?? null,
    hasAttribute: (name) => attributes.has(name),
    id: "",
    get isConnected() {
      for (
        let cursor: FakeNode | null = node;
        cursor !== null;
        cursor = cursor.parent
      ) {
        if (cursor === documentRoot) {
          return true;
        }
      }
      return false;
    },
    offsetHeight: 20,
    get offsetTop() {
      const { parent } = node;
      if (parent === null) {
        return 0;
      }
      return (
        parent.children.indexOf(node) * node.offsetHeight + parent.offsetTop
      );
    },
    parent: null,
    get parentElement() {
      return node.parent;
    },
    remove: () => {
      const { parent } = node;
      if (parent === null) {
        return;
      }
      const index = parent.children.indexOf(node);
      if (index !== -1) {
        parent.children.splice(index, 1);
      }
      node.parent = null;
    },
    removeAttribute: (name) => {
      attributes.delete(name);
    },
    replaceChildren: () => {
      // The DOM detaches them: a removed node's `parentElement` is `null`.
      for (const child of children) {
        child.parent = null;
      }
      children.length = 0;
    },
    scrollIntoView: () => null,
    scrollTop: 0,
    setAttribute: (name, value) => {
      attributes.set(name, value);
    },
    style: {
      get: (name) => properties.get(name),
      setProperty: (name, value) => {
        styleWrites += 1;
        properties.set(name, value);
      },
      writes: () => styleWrites,
    },
    tagName,
    textContent: "",
    value: "",
  };

  // `className` and `classList` are two views of one set, the way they are in
  // the DOM: the layer assigns `className` wholesale for its own nodes.
  let currentClass = "";
  Object.defineProperty(node, "className", {
    configurable: true,
    get: () => currentClass,
    set: (value: string) => {
      currentClass = value;
      classes.clear();
      for (const name of value.split(/\s+/u)) {
        if (name !== "") {
          classes.add(name);
        }
      }
    },
  });

  // The roots carry the attachment answer for their whole subtree, one hop up
  // the parent chain at a time, exactly as a real document would report it.
  const documentRoot = isDocumentRoot ? node : null;
  // A `ui-combobox` on an upgrading page carries the factory's `items` — the
  // capability the layer's probe reads.
  if (tagName === "ui-combobox" && upgradesCombobox) {
    node.items = [];
  }
  return node;
};

/** Every node under `root`, depth first. */
const descendants = (root: FakeNode): FakeNode[] => {
  const found: FakeNode[] = [];
  for (const child of root.children) {
    found.push(child, ...descendants(child));
  }
  return found;
};

/** One named descendant of a node, or `null` when it is not there. */
const findIn = (root: FakeNode | null, className: string): FakeNode | null => {
  if (root === null) {
    return null;
  }
  return descendants(root).find((node) => node.className === className) ?? null;
};

/** The text of one named child block, or `null` when the row lacks it. */
const childText = (row: FakeNode, className: string): string | null => {
  const child = row.children.find((node) => node.className === className);
  return child === undefined ? null : child.textContent;
};

/**
 * The subset of CSS selector syntax the layer uses: `#id`, `.class`, one tag
 * name. Anything else is unsupported on purpose — a new selector shape in the
 * layer should make a test fail here rather than silently match nothing.
 */
const matches = (node: FakeNode, selector: string): boolean => {
  if (selector.startsWith("#")) {
    return node.id === selector.slice(1);
  }
  if (selector.startsWith(".")) {
    return node.classList.contains(selector.slice(1));
  }
  return node.tagName.toLowerCase() === selector.toLowerCase();
};

/** A `<video>` the test drives: the one element the layer is allowed to read. */
export interface FakeVideo extends FakeNode {
  currentTime: number;
  /** Real videos start paused; the harness starts playing, the common case. */
  paused: boolean;
}

export interface LayerHarnessOptions {
  /** The video's playhead when the script runs; default `0`. */
  readonly currentTime?: number;
  /**

  /**
   * Whether to build YouTube's watch page around the video. Default `true`: a
   * page without it is the "no lyrics pane" case, tested explicitly.
   */
  readonly watchPage?: boolean;
  /**
   * Whether the fake page's `ui-combobox` elements upgrade — the capability
   * probe the layer's picker checks before using the hooks' factory. Default
   * `false`: the layer builds its native `<select>` fallback. `true` mirrors
   * the real music page, where the app's preload registered the design
   * system's elements (verified live: a created element upgrades even though
   * YouTube's registry adapter hides it from `customElements.get`).
   */
  readonly upgradesCombobox?: boolean;
  /**
   * The song position the fake player reports, in seconds. Defined builds a
   * `#movie_player` node carrying `getCurrentTime` — the page's own clock the
   * layer prefers over the media element, whose timeline belongs to whatever
   * stream the player last loaded.
   */
  readonly playerTime?: number;
}

/** The `page-type` YouTube puts on the container showing the lyrics tab. */
export const LYRICS_PAGE_TYPE_ATTRIBUTE = "MUSIC_PAGE_TYPE_TRACK_LYRICS";

export interface LayerHarness {
  /** The layer's root node, or `null` when it is not in the page. */
  readonly layer: () => FakeNode | null;
  /** The tab content container the layer anchors into. */
  readonly pane: () => FakeNode | null;
  /** Fires the click listeners of the button carrying `className`. */
  readonly click: (className: string) => void;
  /** Every `.line` row, in render order. */
  readonly rows: () => readonly FakeNode[];
  /** The lyric text of each row: what the listener reads first. */
  readonly lyricsTexts: () => readonly string[];
  /** The translation under each row, `null` where there is none. */
  readonly translationTexts: () => readonly (string | null)[];
  /** The index of the highlighted row, or `-1`. */
  readonly activeIndex: () => number;
  /** How far the layer scrolled its own list, in fake pixels. */
  readonly listScrollTop: () => number;
  /** A CSS custom property set on the scrollable list. */
  readonly listStyle: (name: string) => string | undefined;
  /** The fake tab bar's nodes, keyed by their label. */
  readonly tabs: () => ReadonlyMap<string, FakeNode>;
  /** The header, status and hint text the layer renders. */
  readonly texts: () => {
    readonly hint: string;
    readonly status: string;
    readonly subtitle: string;
    readonly title: string;
  };
  /** The `<style>` node the layer owns, or `null` after teardown. */
  readonly style: () => FakeNode | null;
  /** The text of that style node: the rules the layer is applying right now. */
  readonly styleText: () => string;
  /** The root's class list, which says which surface it is drawing. */
  readonly rootClass: () => string;
  /** The inline `display` the root carries, `undefined` when it sets none. */
  readonly rootDisplay: () => string | undefined;
  /** Every `console.warn` the page saw, in order. */
  readonly warnings: () => readonly string[];
  /** Moves the playhead and runs one clock tick. */
  readonly advanceTo: (seconds: number) => void;
  /** Runs one clock tick without moving the playhead. */
  readonly frame: () => void;
  /** Moves the player's own clock; the next tick reads it. */
  readonly setPlayerTime: (seconds: number) => void;
  /** Whether the layer still has a clock of its own (it does not after teardown). */
  readonly clockRunning: () => boolean;
  /** Emulates the page removing the layer's node (a re-render, a navigation). */
  readonly removeLayer: () => void;
  /** Emulates YouTube replacing the tab container's children on a track change. */
  readonly replacePaneChildren: () => void;
  /** Emulates YouTube dropping the tab container entirely (a restructure). */
  readonly removePane: () => void;
  /** Sets (or, with `null`, clears) the pane's `page-type`. */
  readonly setPaneType: (value: string | null) => void;
  /** Selects the tab whose label is `label`, deselecting the others. */
  readonly selectTab: (label: string) => void;
  /** The `<video>` element, for a test that pauses it or seeks it directly. */
  readonly video: () => FakeVideo;
  /** The bridge the page exposes as `window.lounge`, when a test installs one. */
  readonly setBridge: (
    invoke: (channel: string, payload: unknown) => unknown
  ) => void;
  /** What one page global holds, read from outside the sandbox. */
  readonly global: (name: string) => unknown;
  /** Runs another serialised program in the same page, as a re-enable would. */
  readonly inject: (program: string) => void;
  /** Writes one page global the way another injection would. */
  readonly writeGlobal: (name: string, value: unknown) => void;
  /** Fires the observer the way a real child-list mutation would. */
  readonly mutate: () => void;
  /** Runs the teardown program the plugin injects on disable. */
  readonly teardown: () => void;
}

/**
 * Builds YouTube's watch page skeleton: the tab bar and the content container.
 *
 * Only the parts the layer reads are here — the tab labels, their
 * `aria-selected`, the container's `page-type`, and two children it should step
 * aside from (the queue and the lyrics shelf).
 */
const buildWatchPage = (
  body: FakeNode
): { pane: FakeNode; shelf: FakeNode; tabs: Map<string, FakeNode> } => {
  const sidePanel = createNode("div");
  sidePanel.id = "side-panel";
  const tabsContent = createNode("div");
  tabsContent.id = "tabsContent";
  const tabs = new Map<string, FakeNode>();
  for (const label of ["Up next", "Lyrics", "Comments", "Related"]) {
    const tab = createNode("tp-yt-paper-tab");
    tab.className = "tab-header";
    tab.textContent = label;
    tab.setAttribute("aria-selected", label === "Lyrics" ? "true" : "false");
    tabsContent.append(tab);
    tabs.set(label, tab);
  }
  sidePanel.append(tabsContent);
  body.append(sidePanel);

  const pane = createNode("ytmusic-tab-renderer");
  pane.id = "tab-renderer";
  pane.setAttribute("page-type", LYRICS_PAGE_TYPE_ATTRIBUTE);
  const queue = createNode("div");
  queue.className = "queue";
  queue.textContent = "Playing from";
  const shelf = createNode("ytmusic-section-list-renderer");
  shelf.className = "shelf";
  shelf.textContent = "YouTube's own lyrics";
  pane.append(queue);
  pane.append(shelf);
  body.append(pane);

  return { pane, shelf, tabs };
};

/**
 * Runs one serialised page program against a fake music page.
 *
 * The video is always present: it is the layer's only sanctioned read, and a
 * page without a player is a state the layer already handles by highlighting
 * nothing.
 */
export const runLayerScript = (
  program: string,
  options: LayerHarnessOptions = {}
): LayerHarness => {
  // The fake page's design-system capability, as the test asked for it.
  const upgrades = options?.upgradesCombobox === true;
  const body = createNode("body", true);
  const head = createNode("head", true);
  const video = createNode("video") as FakeVideo;
  video.currentTime = options.currentTime ?? 0;
  video.paused = false;
  body.append(video);

  // The player's own clock, when the page has one: it returns whatever the
  // test last set, which lets a test hold it still while the element's
  // playhead moves — the divergence a real Song/Video toggle produces.
  const playerClock = { seconds: options.playerTime };
  if (playerClock.seconds !== undefined) {
    const player = createNode("div");
    player.id = "movie_player";
    (player as FakeNode & { getCurrentTime: () => number }).getCurrentTime =
      // The node only exists when the option was given, so the `?? 0` is a
      // narrowing formality the closure needs: `setPlayerTime` rewrites the
      // holder, and this read always follows it.
      () => playerClock.seconds ?? 0;
    body.append(player);
  }

  let pane: FakeNode | null = null;
  let tabs = new Map<string, FakeNode>();
  if (options.watchPage !== false) {
    const skeleton = buildWatchPage(body);
    ({ pane, tabs } = skeleton);
  }

  /** Live interval callbacks: the layer's clock, driven by the test. */
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;
  /** Live observers, keyed by their callback. */
  const observers: (() => void)[] = [];
  const warnings: string[] = [];

  const allNodes = (): FakeNode[] => [
    ...descendants(body),
    ...descendants(head),
  ];

  /** The node tree `querySelector` walks, in document order. */
  const searchRoot = (): FakeNode[] => [body, ...allNodes()];

  /**
   * The `new MutationObserver(...)` stand-in: constructible like the real one,
   * and returning the handle the layer calls `observe` / `disconnect` on.
   */
  // oxlint-disable-next-line prefer-arrow-callback -- a constructor must be a function, and `new` rejecting an arrow is the very error this guards.
  const MutationObserverStub = function MutationObserverStub(
    onMutate: () => void
  ): { disconnect: () => null; observe: () => null } {
    observers.push(onMutate);
    return {
      disconnect: () => {
        const index = observers.indexOf(onMutate);
        if (index !== -1) {
          observers.splice(index, 1);
        }
        return null;
      },
      observe: () => null,
    };
  };

  // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- `unknown` IS the contract: the sandbox is a bag of page globals the serialized layer reaches by name, and nothing here types them.
  const sandbox: Record<string, unknown> = {
    // Every page has a registry; the layer's picker discriminates on the
    // capability probe (whether a created `ui-combobox` upgrades), which the
    // fake document's createElement switch drives.
    customElements: {},
    MutationObserver: MutationObserverStub,
    clearInterval: (id: number) => {
      timers.delete(id);
    },
    console: {
      // The layer reports its fallback once; a test reads it back here.
      debug: () => null,
      error: () => null,
      info: () => null,
      log: () => null,
      warn: (message: string) => {
        warnings.push(message);
      },
    },
    document: {
      body,
      createElement: (tagName: string) =>
        // The fake page mirrors the real one: its `ui-combobox` elements
        // upgrade (carry the factory's `items`) exactly when the page says
        // the design system's registration is present.
        createNode(tagName, false, tagName === "ui-combobox" && upgrades),
      getElementById: (id: string) =>
        allNodes().find((node) => node.id === id) ?? null,
      head,
      querySelector: (selector: string) =>
        searchRoot().find((node) => matches(node, selector)) ?? null,
      querySelectorAll: (selector: string) =>
        searchRoot().filter((node) => matches(node, selector)),
    },
    setInterval: (onTick: () => void) => {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, onTick);
      return id;
    },
  };

  // Parsed first: a syntax error in the serialised program must fail here, not
  // as a mysterious "nothing rendered" in the page.
  new Script(program).runInNewContext(sandbox);

  const list = (): FakeNode | null =>
    findIn(layerNode(), "lounge-lyrics-lines");
  const layerNode = (): FakeNode | null =>
    allNodes().find((node) => node.id === "lounge-lyrics") ?? null;
  const rows = (): readonly FakeNode[] => list()?.children ?? [];
  /** Runs the layer's clock once, as 200ms of page time would. */
  const tick = (): void => {
    for (const onTick of timers.values()) {
      onTick();
    }
  };
  const styleNode = (): FakeNode | null =>
    descendants(head).find((node) => node.id === "lounge-lyrics-style") ?? null;

  return {
    activeIndex: () =>
      rows().findIndex((row) => row.classList.contains("active")),
    advanceTo: (seconds) => {
      video.currentTime = seconds;
      tick();
    },
    click: (className) => {
      const target = allNodes().find((node) =>
        node.classList.contains(className)
      );
      target?.fire("click");
    },
    clockRunning: () => timers.size > 0,
    frame: tick,
    setPlayerTime: (seconds) => {
      playerClock.seconds = seconds;
    },
    global: (name) => sandbox[name],
    inject: (next) => {
      new Script(next).runInNewContext(sandbox);
    },
    layer: layerNode,
    listScrollTop: () => list()?.scrollTop ?? 0,
    listStyle: (name) => list()?.style.get(name),
    lyricsTexts: () => rows().map((row) => childText(row, "lyrics") ?? ""),
    mutate: () => {
      for (const onMutate of observers) {
        onMutate();
      }
    },
    pane: () => pane,
    removeLayer: () => {
      layerNode()?.remove();
    },
    removePane: () => {
      pane?.remove();
      pane = null;
    },
    replacePaneChildren: () => {
      pane?.replaceChildren();
    },
    rootClass: () => layerNode()?.className ?? "",
    rootDisplay: () => layerNode()?.style.get("display"),
    rows,
    selectTab: (label) => {
      for (const [name, tab] of tabs) {
        tab.setAttribute("aria-selected", name === label ? "true" : "false");
      }
      // YouTube only marks the container while the LYRICS tab is the one shown.
      if (label === "Lyrics") {
        pane?.setAttribute("page-type", LYRICS_PAGE_TYPE_ATTRIBUTE);
      } else {
        pane?.removeAttribute("page-type");
      }
    },
    setBridge: (invoke) => {
      sandbox.lounge = { invoke };
    },
    setPaneType: (value) => {
      if (value === null) {
        pane?.removeAttribute("page-type");
        return;
      }
      pane?.setAttribute("page-type", value);
    },
    style: styleNode,
    styleText: () => styleNode()?.textContent ?? "",
    video: () => video,
    teardown: () => {
      const { __loungeLyricsTeardown: teardown } = sandbox;
      if (typeof teardown === "function") {
        (teardown as () => void)();
      }
    },
    tabs: () => tabs,
    texts: () => ({
      // The status block hosts the explanation line as its first child (the
      // hint is the second): the block's own textContent stays empty.
      status:
        findIn(layerNode(), "lounge-lyrics-status")?.children[0]?.textContent ??
        "",
      hint: findIn(layerNode(), "lounge-lyrics-hint")?.textContent ?? "",
      subtitle:
        findIn(layerNode(), "lounge-lyrics-subtitle")?.textContent ?? "",
      title: findIn(layerNode(), "lounge-lyrics-title")?.textContent ?? "",
    }),
    translationTexts: () => rows().map((row) => childText(row, "translation")),
    warnings: () => warnings,
    writeGlobal: (name, value) => {
      sandbox[name] = value;
    },
  };
};
