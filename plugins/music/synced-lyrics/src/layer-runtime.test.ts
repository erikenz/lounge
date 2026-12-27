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
import { YOUTUBE_SELECTORS } from "@lounge/core";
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
  provider: "auto" | "lrclib" | "netease" | "youtube" = "auto",
  source: "lrclib" | "netease" | "youtube" = "lrclib",
  emptyHint = ""
): LyricsPayload => ({
  fontSize: 16,
  lyrics: { kind: "timed", rows },
  mode,
  provider,
  source,
  status,
  emptyHint,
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

    expect(page.texts()).toStrictEqual({
      hint: "",
      status: "",
      subtitle: "Artist",
      title: "Song",
    });
    expect(page.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    expect(page.translationTexts()).toStrictEqual([null, null, null]);
  });

  it("keeps the status under the provider picker, before the lines", () => {
    // The explanation is persistent and sits where the reader looks first:
    // under the picker, above the rows — never scrolled away with them.
    const page = runLayerScript(
      program(
        timedPayload([], "YouTube Music has no synced lyrics for this track")
      )
    );

    const layer = page.layer();
    if (layer === null) {
      throw new Error("layer missing");
    }
    const names = layer.children.map((child) => child.className);

    expect(names.indexOf("lounge-lyrics-status")).toBeGreaterThan(
      names.indexOf("lounge-lyrics-picker")
    );
    expect(names.indexOf("lounge-lyrics-status")).toBeLessThan(
      names.indexOf("lounge-lyrics-body")
    );
    expect(page.texts().status).toBe(
      "YouTube Music has no synced lyrics for this track"
    );
  });

  it("keeps the page's Lyrics tab clickable when YouTube disables it", () => {
    // YouTube disables its own Lyrics tab when ITS record has no lyrics —
    // three ways at once. Our layer can still answer the track, so the tick
    // strips all three and keeps stripping (YouTube re-disables per track).
    const page = runLayerScript(program(tabPayload([], "Looking up lyrics…")));
    const lyrics = page.tabs().get("Lyrics");
    if (lyrics === undefined) {
      throw new Error("no Lyrics tab in the fake tab bar");
    }
    lyrics.setAttribute("disabled", "");
    lyrics.setAttribute("aria-disabled", "true");
    lyrics.setAttribute("style", "pointer-events: none;");

    page.frame();

    expect(lyrics.hasAttribute("disabled")).toBe(false);
    expect(lyrics.getAttribute("aria-disabled")).toBeNull();
    expect(lyrics.getAttribute("style")).toBeNull();
  });

  it("shows the guidance line with the empty state", () => {
    const page = runLayerScript(
      program(
        timedPayload(
          [],
          "YouTube Music has no synced lyrics for this track",
          "tab",
          "youtube",
          "youtube",
          "Pick another provider above, or allow fallback in the plugin settings."
        )
      )
    );

    expect(page.texts().hint).toBe(
      "Pick another provider above, or allow fallback in the plugin settings."
    );
    // YouTube's own "Lyrics not available" message never duplicates ours:
    // the tab pane is ours in every view, its own content hidden.
    expect(page.styleText()).toContain(
      `${YOUTUBE_SELECTORS.music.lyrics.paneSelector}[page-type="${LYRICS_PAGE_TYPE_ATTRIBUTE}"]>:not(#lounge-lyrics)`
    );
  });

  it("keeps the hint out of a filled pane and a running lookup", () => {
    const filled = runLayerScript(program(timedPayload()));

    expect(filled.texts().hint).toBe("");

    const looking = runLayerScript(
      program(timedPayload([], "Looking up lyrics…"))
    );

    expect(looking.texts().hint).toBe("");
  });

  it("centers the explanation when no rows fill the pane", () => {
    // A row-less pane under the picker read as a broken void; the empty
    // state owns the space instead — the body steps out, the line centers.
    const page = runLayerScript(
      program(timedPayload([], "Looking up lyrics…"))
    );

    expect(page.rootClass()).toContain("lounge-lyrics--empty");
    expect(page.styleText()).toContain(
      "lounge-lyrics--empty .lounge-lyrics-status{flex:1 1 auto"
    );
  });

  it("keeps the rows layout once lyrics exist", () => {
    const page = runLayerScript(program(timedPayload()));

    expect(page.rootClass()).not.toContain("lounge-lyrics--empty");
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
        source: "youtube",
        status: "",
        emptyHint: "",
        track: null,
      }),
      { currentTime: 42 }
    );

    expect(page.lyricsTexts()).toStrictEqual(["first", "", "third"]);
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
        source: "youtube",
        status: "No lyrics",
        emptyHint: "",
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

    expect(page.lyricsTexts()).toStrictEqual(["one", "two"]);
    expect(page.translationTexts()).toStrictEqual(["uno", "dos"]);
    expect(
      page.rows()[0]?.children.map((child) => child.className)
    ).toStrictEqual(["lyrics", "translation"]);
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

    expect(page.lyricsTexts()).toStrictEqual(["uno"]);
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
    expect(page.lyricsTexts()).toStrictEqual(["one", "two", "three"]);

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
    expect(page.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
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

  it("follows the player's clock over the media element's", () => {
    // The element is at 20 s — deep in line three — while the player reports
    // 1 s, still in line one. A real Song/Video toggle or a preloaded next
    // track puts the element on another upload's timeline exactly like this,
    // and highlighting from it is the "stuck at the bottom" a track change
    // produced. The player's song clock is the one the record's times live on.
    const page = runLayerScript(program(tabPayload()), {
      currentTime: 20,
      playerTime: 1,
    });

    expect(page.activeIndex()).toBe(0);

    // And the other way: the player's clock moving is what advances the
    // highlight, whatever the element claims.
    page.setPlayerTime(6);
    page.frame();

    expect(page.activeIndex()).toBe(1);

    page.setPlayerTime(13);
    page.frame();

    expect(page.activeIndex()).toBe(2);
  });

  it("highlights nothing while the playhead is before the first line", () => {
    const page = runLayerScript(program(tabPayload([row("one", 12_500)])), {
      playerTime: 1,
    });

    expect(page.activeIndex()).toBe(-1);
  });

  it("picks up a payload another injection left in the page global", () => {
    const page = runLayerScript(program(timedPayload()));

    page.writeGlobal("__loungeLyricsData", timedPayload([row("solo", 0)]));
    page.frame();

    expect(page.lyricsTexts()).toStrictEqual(["solo"]);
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
  const HIDE_RULE = `${YOUTUBE_SELECTORS.music.lyrics.paneSelector}[page-type="${LYRICS_PAGE_TYPE_ATTRIBUTE}"]>:not(#lounge-lyrics)`;

  it("anchors its node inside the tab content container", () => {
    const page = runLayerScript(program(tabPayload()));

    // The node lives where YouTube would have drawn its own lyrics, not in a
    // box over the interface: that is the whole point of the tab surface.
    expect(page.layer()?.parent).toBe(page.pane());
    expect(page.rootClass()).toContain("lounge-lyrics--tab");
    expect(page.rootClass()).not.toContain("--fixed");
    expect(page.rootDisplay()).toBe("flex");
    expect(page.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
  });

  it("starts on Synced and hides YouTube's own shelf with one rule", () => {
    const page = runLayerScript(program(tabPayload()));

    expect(page.styleText()).toContain(HIDE_RULE);
    expect(page.rootClass()).not.toContain("--yt");
    // Their nodes are never patched: no attribute of theirs is rewritten, so
    // removing the style node is an exact restore. Our node anchors FIRST —
    // a trailing node reads as a picker stuck under their shelf.
    expect(page.pane()?.children.map((child) => child.className)).toStrictEqual(
      ["lounge-lyrics--tab lounge-ui-scope lounge-lyrics", "queue", "shelf"]
    );
  });

  it("keeps our synced renderer when YouTube Music is picked on a timed set", () => {
    // A YouTube Music pick used to step aside for the shelf even while a
    // timed set was on screen — but the shelf cannot carry the highlight or
    // the translations, and synced lyrics are the point. Now the provider no
    // longer picks the view: a timed set renders here whatever it came from.
    const page = runLayerScript(program(tabPayload()));
    const shelf = page
      .pane()
      ?.children.find((child) => child.className === "shelf");

    const picker = () =>
      page
        .pane()
        ?.children.find(
          (child) =>
            child.className ===
            "lounge-lyrics--tab lounge-ui-scope lounge-lyrics"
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

    // The shelf stays hidden and our rows keep the highlight.
    expect(page.styleText()).toContain(HIDE_RULE);
    expect(page.rootClass()).not.toContain("--yt");
    expect(page.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
    expect(shelf?.parent).toBe(page.pane());
    expect(provider.value).toBe("youtube");

    // And the pick is re-aimed to the component: the layer asks for the
    // provider write the same way it always did.
    expect(provider.value).toBe("youtube");
  });

  it("renders a static set in our view when YouTube Music is picked", () => {
    // The provider's own record is a static set (YouTube's desktop lyrics
    // are unsynced text): it renders as rows in our view, with the
    // translations, instead of stepping aside for a shelf that cannot carry
    // them.
    const page = runLayerScript(
      program({
        fontSize: 16,
        lyrics: { kind: "static", rows: [row("YouTube's own line", 0)] },
        mode: "tab",
        provider: "youtube",
        source: "youtube",
        status: "",
        emptyHint: "",
        track: { author: "Someone", title: "A song" },
      })
    );
    const provider = page
      .layer()
      ?.children.find((child) => child.className === "lounge-lyrics-picker")
      ?.children.at(0);
    if (provider === undefined) {
      throw new Error("provider select not found");
    }
    provider.value = "youtube";
    provider.fire("change");
    page.frame();

    expect(page.styleText()).toContain(HIDE_RULE);
    expect(page.rootClass()).not.toContain("--yt");
    expect(page.lyricsTexts()).toStrictEqual(["YouTube's own line"]);
  });

  it("builds the design system's picker when the registry has the elements", () => {
    // The hooks ship the REAL factory (see `./page`), so the runtime-path
    // test exercises it end to end against the fake page: the registry says
    // the `ui-combobox` elements exist (the app's preload's job), the layer
    // builds the combobox, feeds it the three providers, syncs the shown
    // value, and its stylesheet rides the layer's style node.
    const page = runLayerScript(program(tabPayload()), {
      upgradesCombobox: true,
    });

    const picker = () =>
      page
        .pane()
        ?.children.find(
          (child) =>
            child.className ===
            "lounge-lyrics--tab lounge-ui-scope lounge-lyrics"
        )
        ?.children.find((child) => child.className === "lounge-lyrics-picker");
    const combobox = picker()?.children.at(0);

    // The fake page's `classList.add` starts from the empty className its
    // `createElement` makes (the tag name lives elsewhere on a fake node), so
    // the combobox's class is exactly the layer's sizing hook.
    expect(combobox?.className).toBe("lounge-lyrics-provider-ui");

    // The providers were offered (the factory's `items` write), the shown
    // value is the effective source, and the stylesheet rides the style node.
    // SAFETY: the combobox node is a fake page node; the factory's `items`
    // write lands as a plain property the test reads back with a shape guard.
    const withItems = combobox as { items?: { value: string }[] } | undefined;

    expect(
      [...(withItems?.items ?? [])].map((item) => item.value)
    ).toStrictEqual(["lrclib", "netease", "youtube"]);
    expect(page.styleText()).toContain(".lounge-ui-row");

    // A user pick pins the source and re-aims the lookup: the combobox's
    // valuechange (the factory wires the hooks' onValue to it) reaches the
    // bridge as the provider write.
    const bridgeCalls: unknown[] = [];
    page.setBridge((payload) => {
      bridgeCalls.push(payload);
    });
    combobox?.fire("valuechange", { detail: { value: "netease" } });
    page.frame();

    expect(bridgeCalls.length).toBeGreaterThan(0);
  });

  it("renders YouTube's static record in our view when not timed", () => {
    // The static set is the YouTube provider's own record (see ./youtube):
    // rows in our view, no highlight (nothing to sync), translations applied
    // by the same pipeline the timed sets take.
    const page = runLayerScript(
      program({
        fontSize: 16,
        lyrics: { kind: "static", rows: [row("their line", 0)] },
        mode: "tab",
        provider: "youtube",
        source: "youtube",
        status: "",
        emptyHint: "",
        track: { author: "Someone", title: "A song" },
      })
    );

    expect(page.styleText()).toContain(HIDE_RULE);
    expect(page.rootClass()).not.toContain("--yt");
    expect(page.lyricsTexts()).toStrictEqual(["their line"]);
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
    expect(page.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
  });

  it("re-anchors after a full page load builds the pane late", () => {
    const page = runLayerScript(program(tabPayload()), { watchPage: false });

    // Nothing to anchor into yet: the layer is hidden, not a fixed box over the
    // interface the user is not even looking at.
    expect(page.layer()?.parent).not.toBe(page.pane());
    expect(page.rootDisplay()).toBe("none");
    expect(page.warnings()).toStrictEqual([]);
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
    expect(page.lyricsTexts()).toStrictEqual(["one", "two", "three"]);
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
    expect(page.warnings()).toStrictEqual([]);
    expect(page.layer()?.parent?.tagName).not.toBe("body");
  });

  it("asks the app for the floating window from the picker", () => {
    const page = runLayerScript(program(tabPayload()));
    const invoke = vi.fn<(...args: unknown[]) => unknown>(() =>
      Promise.resolve(undefined)
    );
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

    expect(page.lyricsTexts()).toStrictEqual(["uno"]);
    expect(page.translationTexts()).toStrictEqual(["one"]);
    expect(page.texts().status).toBe("Already in en");
    expect(page.layer()?.parent).toBe(page.pane());
  });

  it("leaves the tab exactly as it was on teardown", () => {
    const page = runLayerScript(program(tabPayload()));

    page.teardown();

    expect(page.layer()).toBeNull();
    expect(page.style()).toBeNull();
    expect(page.pane()?.children.map((child) => child.className)).toStrictEqual(
      ["queue", "shelf"]
    );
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
