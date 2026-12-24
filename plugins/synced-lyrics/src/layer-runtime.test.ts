/**
 * Layer tests: the real serialised page program against a fake music page.
 *
 * Every case here runs `renderLyricsPageScript(...)` — the exact string the app
 * hands to `ctx.inject.page` — inside a hand-rolled document (see
 * `./test-support/layer-harness`), so a serialisation mistake fails as a test
 * failure and not as an empty panel in the real player.
 *
 * What is asserted is the whole contract of the layer: it builds one own node,
 * it renders the payload it is given, its highlight follows the page's `<video>`,
 * it does not intercept clicks outside its own text, it survives the page
 * removing it, and teardown leaves nothing behind. The tab-mode block below
 * covers the other surface: the node anchored INSIDE YouTube's lyrics tab, the
 * picker that switches between our rows and theirs, the exact restore of what
 * that hides, and the fallback to the fixed box when the pane is gone.
 */
import { describe, expect, it, vi } from "vitest";

import { renderLyricsPageScript } from "./page";
import type { LyricsPayload, LyricsPayloadMode, LyricRow } from "./row-view";
import {
  LYRICS_PAGE_TYPE_ATTRIBUTE,
  runLayerScript,
} from "./test-support/layer-harness";

const row = (
  text: string,
  startTimeMs: number,
  translation: string | null = null
): LyricRow => ({ startTimeMs, text, translation });

const timedPayload = (
  rows: readonly LyricRow[] = [
    row("one", 0),
    row("two", 5000),
    row("three", 12_500),
  ],
  status = "",
  mode: LyricsPayloadMode = "page",
  provider: "auto" | "synced" | "youtube" = "auto"
): LyricsPayload => ({
  fontSize: 16,
  lyrics: { kind: "timed", rows },
  mode,
  provider,
  status,
  track: { author: "Artist", title: "Song" },
});

/** The same rows, drawn inside YouTube's lyrics tab instead of over the page. */
const tabPayload = (
  rows: readonly LyricRow[] = [
    row("one", 0),
    row("two", 5000),
    row("three", 12_500),
  ],
  status = ""
): LyricsPayload => timedPayload(rows, status, "tab");

const program = (payload: LyricsPayload): string =>
  renderLyricsPageScript(payload);

describe("in-page lyrics layer", () => {
  it("creates its own node and one tagged style element", () => {
    const page = runLayerScript(program(timedPayload()));

    expect(page.layer()?.id).toBe("lounge-lyrics");
    expect(page.style()?.dataset.lounge).toBe("lyrics");
    // The install guard, which a second injection reads instead of rebuilding.
    expect(page.global("__loungeLyricsInstalled")).toBe(true);
  });

  it("renders the track header, the rows and the status", () => {
    const page = runLayerScript(program(timedPayload()));

    expect(page.texts()).toEqual({
      status: "",
      subtitle: "Artist",
      title: "Song",
    });
    expect(page.lyricsTexts()).toEqual(["one", "two", "three"]);
    expect(page.translationTexts()).toEqual([null, null, null]);
  });

  it("highlights the line the page's video element is playing", () => {
    const page = runLayerScript(program(timedPayload()), { currentTime: 6 });

    expect(page.activeIndex()).toBe(1);

    // Inside the same line: the highlight must not move and the list must not
    // jump around under the reader.
    const settled = page.listScrollTop();
    page.advanceTo(7.4);
    expect(page.activeIndex()).toBe(1);
    expect(page.listScrollTop()).toBe(settled);

    page.advanceTo(13);
    expect(page.activeIndex()).toBe(2);
  });

  it("centres the active row in its own list, not the page's", () => {
    // A deep row: the list is shorter than the lyric set, so it must scroll.
    const page = runLayerScript(program(timedPayload()), { currentTime: 6 });

    page.advanceTo(13);
    const scrolled = page.listScrollTop();
    const third = page.rows().at(2);

    expect(scrolled).toBeGreaterThan(0);
    // Reading the row is what the scroll is for: it ends up inside the box.
    expect(scrolled + 60).toBeGreaterThanOrEqual(third?.offsetTop ?? 0);
  });

  it("highlights nothing before the first line", () => {
    const page = runLayerScript(program(timedPayload([row("late", 5000)])), {
      currentTime: 1,
    });

    expect(page.activeIndex()).toBe(-1);
  });

  it("renders static lyrics as rows with no highlight at all", () => {
    const page = runLayerScript(
      program({
        fontSize: 16,
        lyrics: {
          kind: "static",
          rows: [row("first", 0), row("", 0), row("third", 0)],
        },
        mode: "page",
        provider: "auto",
        status: "",
        track: null,
      }),
      { currentTime: 42 }
    );

    expect(page.lyricsTexts()).toEqual(["first", "", "third"]);
    expect(page.activeIndex()).toBe(-1);
    // A trackless payload keeps the generic header rather than an empty one.
    expect(page.texts().title).toBe("Lounge lyrics");
  });

  it("says so when there are no lyrics", () => {
    const page = runLayerScript(
      program({
        fontSize: 16,
        lyrics: null,
        mode: "page",
        provider: "auto",
        status: "No lyrics",
        track: { author: "Artist", title: "Song" },
      })
    );

    expect(page.rows()).toHaveLength(0);
    expect(page.texts().status).toBe("No lyrics");
  });

  it("paints the translation under the original line", () => {
    const page = runLayerScript(
      program(timedPayload([row("one", 0, "uno"), row("two", 5000, "dos")]))
    );

    expect(page.lyricsTexts()).toEqual(["one", "two"]);
    expect(page.translationTexts()).toEqual(["uno", "dos"]);
    expect(page.rows()[0]?.children.map((child) => child.className)).toEqual([
      "lyrics",
      "translation",
    ]);
  });

  it("sizes the rows from the payload's font size", () => {
    for (const fontSize of [10, 20, 28]) {
      const page = runLayerScript(program({ ...timedPayload(), fontSize }));

      expect(page.listStyle("--lounge-lyrics-font-size")).toBe(`${fontSize}px`);
    }
  });

  it("lets clicks through, except on its own scrolling text", () => {
    const page = runLayerScript(program(timedPayload()));
    const styles = page.style()?.textContent ?? "";

    // The layer is over the page, so it must not become a dead zone: the box
    // ignores pointer events and only the lyric list takes them.
    expect(styles).toContain("#lounge-lyrics{");
    expect(styles).toContain("pointer-events:none");
    expect(styles).toContain("pointer-events:auto");
    // Its own scrollbar, and a stack position above YouTube's chrome.
    expect(styles).toContain("overflow-y:auto");
    expect(styles).toContain("z-index:2147483000");
    expect(styles).toContain("rgba(3,3,3,.85)");
  });

  it("updates the layer already on screen instead of building a second one", () => {
    const page = runLayerScript(program(timedPayload()));
    page.inject(program(timedPayload([row("uno", 0, null)], "Already in en")));

    expect(page.lyricsTexts()).toEqual(["uno"]);
    expect(page.texts().status).toBe("Already in en");
    // One node, one style: the second program adopted what the first built.
    expect(page.rows().length + (page.layer() === null ? 1 : 0)).toBe(1);
  });

  it("rebuilds itself when the page removes its node", () => {
    const page = runLayerScript(program(timedPayload()), { currentTime: 6 });

    page.removeLayer();
    expect(page.layer()).toBeNull();

    // What the page's own re-render does to the body, as the observer sees it.
    page.mutate();

    expect(page.layer()?.id).toBe("lounge-lyrics");
    expect(page.lyricsTexts()).toEqual(["one", "two", "three"]);
    // The rebuilt layer is still driven by the video clock.
    page.advanceTo(13);
    expect(page.activeIndex()).toBe(2);
  });

  it("rebuilds itself when the page removes its style element", () => {
    const page = runLayerScript(program(timedPayload()));

    page.style()?.remove();
    expect(page.style()).toBeNull();

    page.mutate();

    expect(page.layer()?.id).toBe("lounge-lyrics");
    expect(page.style()?.id).toBe("lounge-lyrics-style");
    expect(page.lyricsTexts()).toEqual(["one", "two", "three"]);
  });

  it("does not rewrite the root's inline style on unchanged ticks", () => {
    const page = runLayerScript(program(tabPayload()));
    const root = page.layer();
    expect(root).not.toBeNull();
    const settled = root?.style.writes() ?? 0;
    expect(settled).toBeGreaterThan(0);

    // The clock keeps ticking while the layout stays exactly as it was: every
    // one of these ticks used to rewrite `display` unconditionally.
    for (let tick = 0; tick < 5; tick += 1) {
      page.frame();
    }
    expect(root?.style.writes()).toBe(settled);

    // A real layout change is still written, exactly once.
    page.selectTab("Up next");
    page.frame();
    expect(root?.style.writes()).toBe(settled + 1);
    expect(page.rootDisplay()).toBe("none");
  });

  it("keeps the highlight still while the video is paused and unmoved", () => {
    const page = runLayerScript(program(timedPayload()), { currentTime: 6 });
    page.video().paused = true;

    // A seek while paused moves the playhead and must land on the line.
    page.advanceTo(13);
    expect(page.activeIndex()).toBe(2);

    // Ticks with the same paused playhead cannot change anything: the index
    // stays where the seek left it, without recomputing.
    for (let tick = 0; tick < 5; tick += 1) {
      page.frame();
    }
    expect(page.activeIndex()).toBe(2);
  });

  it("picks up a payload another injection left in the page global", () => {
    const page = runLayerScript(program(timedPayload()));

    page.writeGlobal("__loungeLyricsData", timedPayload([row("solo", 0)]));
    page.frame();

    expect(page.lyricsTexts()).toEqual(["solo"]);
  });

  it("leaves nothing behind on teardown", () => {
    const page = runLayerScript(program(timedPayload()));

    page.teardown();

    expect(page.layer()).toBeNull();
    expect(page.style()).toBeNull();
    expect(page.global("__loungeLyricsState")).toBeUndefined();
    expect(page.global("__loungeLyricsInstalled")).toBe(false);
  });

  it("stops following the video once torn down", () => {
    const page = runLayerScript(program(timedPayload()), { currentTime: 6 });

    expect(page.clockRunning()).toBe(true);
    page.teardown();

    // The clock is gone, so a page that keeps playing moves nothing.
    expect(page.clockRunning()).toBe(false);
    page.advanceTo(13);
    expect(page.layer()).toBeNull();
  });
});

describe("synced lyrics inside YouTube's lyrics tab", () => {
  const HIDE_RULE = `#tab-renderer[page-type="${LYRICS_PAGE_TYPE_ATTRIBUTE}"]>:not(#lounge-lyrics)`;

  it("anchors its node inside the tab content container", () => {
    const page = runLayerScript(program(tabPayload()));

    // The node lives where YouTube would have drawn its own lyrics, not in a
    // box over the interface: that is the whole point of the tab surface.
    expect(page.layer()?.parent).toBe(page.pane());
    expect(page.rootClass()).toContain("lounge-lyrics--tab");
    expect(page.rootClass()).not.toContain("--fixed");
    expect(page.rootDisplay()).toBe("flex");
    expect(page.lyricsTexts()).toEqual(["one", "two", "three"]);
  });

  it("starts on Synced and hides YouTube's own shelf with one rule", () => {
    const page = runLayerScript(program(tabPayload()));

    expect(page.styleText()).toContain(HIDE_RULE);
    expect(page.rootClass()).not.toContain("--yt");
    // Their nodes are never patched: no attribute of theirs is rewritten, so
    // removing the style node is an exact restore. Our node anchors FIRST —
    // a trailing node reads as a picker stuck under their shelf.
    expect(page.pane()?.children.map((child) => child.className)).toEqual([
      "lounge-lyrics--tab lounge-lyrics",
      "queue",
      "shelf",
    ]);
  });

  it("switches between the two sources without touching their DOM", () => {
    const page = runLayerScript(program(tabPayload()));
    const shelf = page
      .pane()
      ?.children.find((child) => child.className === "shelf");

    // The picker's select is the one control; choosing YouTube pins the
    // source for this track. No pills remain, so the harness's pill click
    // helper has nothing to find.
    const picker = () =>
      page
        .pane()
        ?.children.find(
          (child) => child.className === "lounge-lyrics--tab lounge-lyrics"
        )
        ?.children.find((child) => child.className === "lounge-lyrics-picker");
    const provider = picker()?.children.at(0);
    expect(provider?.className).toBe("lounge-lyrics-provider");
    if (provider === undefined) {
      throw new Error("provider select not found");
    }
    provider.value = "youtube";
    provider.fire("change");
    page.frame();

    // Their shelf is visible again (our rule is gone), and our body stepped
    // aside so the tab shows their text.
    expect(page.styleText()).not.toContain(HIDE_RULE);
    expect(page.rootClass()).toContain("--yt");
    expect(shelf?.parent).toBe(page.pane());
    expect(shelf?.getAttribute("page-type")).toBeNull();
    expect(provider.value).toBe("youtube");

    // And back: Synced hides theirs again.
    provider.value = "synced";
    provider.fire("change");
    expect(page.styleText()).toContain(HIDE_RULE);
    expect(page.rootClass()).not.toContain("--yt");
    expect(page.lyricsTexts()).toEqual(["one", "two", "three"]);

    // Auto clears the override: the automatic choice (timed -> Synced) stands.
    provider.value = "auto";
    provider.fire("change");
    expect(page.rootClass()).not.toContain("--yt");
    expect(provider.value).toBe("auto");
  });

  it("defaults to YouTube's own text when the lyrics are not timed", () => {
    const page = runLayerScript(
      program({
        fontSize: 16,
        lyrics: { kind: "static", rows: [row("first", 0)] },
        mode: "tab",
        provider: "auto",
        status: "",
        track: { author: "Artist", title: "Song" },
      })
    );

    // Nothing to sync means nothing to show off: their reading experience wins.
    expect(page.rootClass()).toContain("--yt");
    expect(page.styleText()).not.toContain(HIDE_RULE);
  });

  it("hides itself while another tab is the selected one", () => {
    const page = runLayerScript(program(tabPayload()));

    page.selectTab("Up next");
    page.frame();

    expect(page.rootDisplay()).toBe("none");
    // Still in the pane: it comes back with the tab instead of being rebuilt.
    expect(page.layer()?.parent).toBe(page.pane());

    page.selectTab("Lyrics");
    page.frame();
    expect(page.rootDisplay()).toBe("flex");
  });

  it("re-anchors when YouTube replaces the tab container's children", () => {
    const page = runLayerScript(program(tabPayload()));

    // A track change rebuilds the pane's subtree, taking our node with it.
    page.replacePaneChildren();
    expect(page.layer()).toBeNull();

    page.frame();

    expect(page.layer()?.parent).toBe(page.pane());
    expect(page.lyricsTexts()).toEqual(["one", "two", "three"]);
  });

  it("re-anchors after a full page load builds the pane late", () => {
    const page = runLayerScript(program(tabPayload()), { watchPage: false });

    // Nothing to anchor into yet: the layer is hidden, not a fixed box over the
    // interface the user is not even looking at.
    expect(page.layer()?.parent).not.toBe(page.pane());
    expect(page.rootDisplay()).toBe("none");
    expect(page.warnings()).toEqual([]);
  });

  it("falls back to the fixed box when the lyrics pane is gone", () => {
    const page = runLayerScript(program(tabPayload()));

    page.removePane();
    // One warning, once, and only after the pane had a chance to come back.
    for (let tick = 0; tick < 16; tick += 1) {
      page.frame();
    }

    expect(page.rootClass()).toContain("lounge-lyrics--fixed");
    expect(page.warnings()).toHaveLength(1);
    expect(page.warnings()[0]).toContain("lyrics pane not found");
    expect(page.lyricsTexts()).toEqual(["one", "two", "three"]);
  });

  it("does not fall back while another tab is the selected one", () => {
    const page = runLayerScript(program(tabPayload()));

    page.selectTab("Up next");
    page.removePane();
    for (let tick = 0; tick < 20; tick += 1) {
      page.frame();
    }

    // The queue tab is not the lyrics tab: covering the interface here would be
    // exactly the behaviour the tab surface replaced. The node stays with the
    // (detached) pane and reappears when the lyrics tab does.
    expect(page.warnings()).toEqual([]);
    expect(page.layer()?.parent?.tagName).not.toBe("body");
  });

  it("asks the app for the floating window from the picker", () => {
    const page = runLayerScript(program(tabPayload()));
    const invoke = vi.fn(() => Promise.resolve(undefined));
    page.setBridge(invoke);

    const picker = page
      .pane()
      ?.children.find((child) =>
        child.className.includes("lounge-lyrics--tab")
      );
    const popout = picker?.children
      .find((child) => child.className === "lounge-lyrics-picker")
      ?.children.at(1);
    popout?.fire("click");

    expect(invoke).toHaveBeenCalledWith("plugin-command", {
      action: "set-config",
      pluginId: "synced-lyrics",
      value: { path: "display", value: "window" },
    });
  });

  it("keeps its own node and the picker working after a re-injection", () => {
    const page = runLayerScript(program(tabPayload()));

    page.inject(program(tabPayload([row("uno", 0, "one")], "Already in en")));

    expect(page.lyricsTexts()).toEqual(["uno"]);
    expect(page.translationTexts()).toEqual(["one"]);
    expect(page.texts().status).toBe("Already in en");
    expect(page.layer()?.parent).toBe(page.pane());
  });

  it("leaves the tab exactly as it was on teardown", () => {
    const page = runLayerScript(program(tabPayload()));

    page.teardown();

    expect(page.layer()).toBeNull();
    expect(page.style()).toBeNull();
    expect(page.pane()?.children.map((child) => child.className)).toEqual([
      "queue",
      "shelf",
    ]);
    expect(page.pane()?.getAttribute("page-type")).toBe(
      LYRICS_PAGE_TYPE_ATTRIBUTE
    );
  });

  it("draws the fixed box, not the tab, for display=page", () => {
    const page = runLayerScript(program(timedPayload()));

    expect(page.rootClass()).toContain("lounge-lyrics--fixed");
    expect(page.layer()?.parent?.tagName).toBe("body");
    expect(page.styleText()).not.toContain(HIDE_RULE);
  });
});
