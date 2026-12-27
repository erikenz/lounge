import { Script } from "node:vm";

import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import { buildDuplicateReport, normalizeTitle } from "./duplicates";
import plugin from "./index";
import { parsePlaylistPage } from "./playlist";
import { renderDuplicateFinderScript } from "./script";
import { createTestContext } from "./test-support";

const entry = (
  index: number,
  videoId: string,
  title: string,
  author: string,
  durationText?: string
) => ({ author, durationText, index, title, videoId });

describe("duplicate-finder detection", () => {
  it("strips version qualifiers from titles", () => {
    expect(normalizeTitle("Numb - 2011 Remaster")).toBe("numb");
    expect(normalizeTitle("Numb (Live in Texas)")).toBe("numb");
    expect(normalizeTitle("Numb (feat. Someone)")).toBe("numb");
  });

  it("separates exact matches from variants and ignores unrelated tracks", () => {
    const report = buildDuplicateReport([
      entry(1, "v1", "Numb", "Linkin Park", "3:07"),
      entry(2, "v1", "Numb", "Linkin Park", "3:07"),
      entry(3, "v2", "Numb (Live in Texas)", "Linkin Park", "3:50"),
      entry(4, "v3", "In the End", "Linkin Park", "3:36"),
      entry(5, "v4", "Numb / Encore", "Jay-Z & Linkin Park", "3:25"),
    ]);

    expect(report.exact).toHaveLength(1);
    expect(report.exact[0]?.entries.map((e) => e.index)).toStrictEqual([1, 2]);
    expect(report.variants).toHaveLength(1);
    expect(report.variants[0]?.entries.map((e) => e.index)).toStrictEqual([
      1, 2, 3,
    ]);
  });

  it("reports nothing for distinct songs", () => {
    const report = buildDuplicateReport([
      entry(1, "v1", "Alpha", "A"),
      entry(2, "v2", "Beta", "B"),
    ]);

    expect(report.exact).toStrictEqual([]);
    expect(report.variants).toStrictEqual([]);
  });
});

describe("duplicate-finder playlist parsing", () => {
  it("parses playlistVideoRenderer pages with continuation and editability", () => {
    const page = parsePlaylistPage({
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicEditablePlaylistDetailHeaderRenderer: {
                          title: { runs: [{ text: "Electronic" }] },
                        },
                      },
                      {
                        playlistVideoListRenderer: {
                          isEditable: true,
                          contents: [
                            {
                              playlistVideoRenderer: {
                                lengthText: { simpleText: "4:18" },
                                setVideoId: "set-1",
                                shortBylineText: { runs: [{ text: "Artist" }] },
                                title: { runs: [{ text: "Stampede" }] },
                                videoId: "v1",
                              },
                            },
                            {
                              continuationItemRenderer: {
                                continuationEndpoint: {
                                  continuationCommand: { token: "token-1" },
                                },
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    });

    expect(page.title).toBe("Electronic");
    expect(page.editable).toBe(true);
    expect(page.continuation).toBe("token-1");
    expect(page.items).toStrictEqual([
      {
        author: "Artist",
        durationText: "4:18",
        setVideoId: "set-1",
        title: "Stampede",
        videoId: "v1",
      },
    ]);
  });

  it("follows the playlist host continuation, not the suggestions continuation", () => {
    const page = parsePlaylistPage({
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              playlistVideoListRenderer: {
                                isEditable: true,
                                contents: [
                                  {
                                    playlistVideoRenderer: {
                                      setVideoId: "s1",
                                      shortBylineText: {
                                        runs: [{ text: "Artist" }],
                                      },
                                      title: { runs: [{ text: "Song" }] },
                                      videoId: "v1",
                                    },
                                  },
                                  {
                                    continuationItemRenderer: {
                                      continuationEndpoint: {
                                        continuationCommand: {
                                          token: "playlist-next",
                                        },
                                      },
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                      {
                        continuationItemRenderer: {
                          continuationEndpoint: {
                            continuationCommand: { token: "suggestions-next" },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    });

    expect(page.continuation).toBe("playlist-next");
    expect(page.editable).toBe(true);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.videoId).toBe("v1");
  });

  it("parses playlist continuation response items", () => {
    const page = parsePlaylistPage({
      onResponseReceivedActions: [
        {
          appendContinuationItemsAction: {
            continuationItems: [
              {
                playlistVideoRenderer: {
                  setVideoId: "s2",
                  shortBylineText: { runs: [{ text: "Artist" }] },
                  title: { runs: [{ text: "Next song" }] },
                  videoId: "v2",
                },
              },
              {
                continuationItemRenderer: {
                  continuationEndpoint: {
                    continuationCommand: { token: "page-3" },
                  },
                },
              },
            ],
          },
        },
      ],
    });

    expect(page.continuation).toBe("page-3");
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.videoId).toBe("v2");
    expect(page.editable).toBe(false);
  });

  it("parses a non-editable musicResponsiveListItemRenderer page", () => {
    const page = parsePlaylistPage({
      contents: {
        musicDetailHeaderRenderer: {
          title: { runs: [{ text: "Album" }] },
        },
        musicResponsiveListItemRenderer: {
          flexColumns: [
            {
              musicResponsiveListItemFlexColumnRenderer: {
                text: { runs: [{ text: "Song" }] },
              },
            },
            {
              musicResponsiveListItemFlexColumnRenderer: {
                text: { runs: [{ text: "Artist" }] },
              },
            },
          ],
          playlistItemData: { videoId: "v9" },
        },
      },
    });

    expect(page.editable).toBe(false);
    expect(page.title).toBe("Album");
    expect(page.items[0]).toMatchObject({
      author: "Artist",
      title: "Song",
      videoId: "v9",
    });
  });
});

describe("duplicate-finder definition", () => {
  it("declares page injection and no panel", () => {
    expect(plugin.id).toBe("duplicate-finder");
    expect(describeSettings(plugin)?.injectsIntoPage).toBe(true);
    expect(plugin.openPanel).toBeUndefined();
  });

  it("injects the button script and tears it down", async () => {
    const { cleanup, ctx } = await createTestContext(plugin);
    const injects: string[] = [];
    const withInject: typeof ctx = {
      ...ctx,
      inject: {
        page: (script: string) => {
          injects.push(script);
          return Promise.resolve();
        },
      },
    };

    const dispose = plugin.component?.(withInject);

    expect(injects).toHaveLength(1);
    expect(injects[0]).toContain("lounge-duplicate-menu-item");

    if (typeof dispose === "function") {
      dispose();
    }

    expect(injects.at(-1)).toContain("__loungeDuplicateFinder");

    await cleanup();
  });
});

describe("duplicate-finder script", () => {
  it("renders a self-contained dialog script with escaped payloads", () => {
    const script = renderDuplicateFinderScript({
      editable: true,
      exact: [],
      playlistId: "PL1",
      status: "bad </script>",
      title: "Electronic",
      total: 2,
      variants: [],
    });

    expect(script).not.toContain("</script>");
    expect(script).toContain("lounge-duplicate-backdrop");
    expect(() => new Script(script)).not.toThrow();
  });

  it("adds the item to the playlist header's three-dot action menu", () => {
    const script = renderDuplicateFinderScript();

    expect(script).toContain(YOUTUBE_SELECTORS.music.menu.popupSelector);
    expect(script).toContain(YOUTUBE_SELECTORS.music.menu.listboxSelector);
    expect(script).toContain("Find in playlist");
    expect(script).toContain("loungeDuplicateOverflowX");
    expect(script).toContain("onMenuWheel");
    expect(script).not.toContain("loungeDuplicateMaxHeight");
    expect(script).not.toContain("lounge-duplicate-button");
    expect(script).not.toContain("onFind");
    expect(() => new Script(script)).not.toThrow();
  });

  it("never checks a checkbox by default", () => {
    const script = renderDuplicateFinderScript({
      editable: true,
      exact: [
        {
          entries: [
            { ...entry(1, "v1", "Song", "Artist"), setVideoId: "s1" },
            { ...entry(2, "v1", "Song", "Artist"), setVideoId: "s2" },
          ],
          key: "exact:v1",
          label: "Song — Artist",
        },
      ],
      playlistId: "PL1",
      variants: [],
    });

    expect(script).not.toContain('checked=""');
    expect(script).not.toContain("checked=");
  });
});
