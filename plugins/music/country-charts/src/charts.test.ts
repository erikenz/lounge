import { CHART_COUNTRY_OPTIONS, isRecord } from "@lounge/core";
import { describe, expect, it } from "vitest";

import {
  normalizePlaylistRows,
  parseChartResponse,
  parseCountryOptions,
  parsePlaylistItems,
} from "./charts";

const menuOption = (entityKey: string, label: string) => ({
  musicMultiSelectMenuItemRenderer: {
    formItemEntityKey: entityKey,
    title: { runs: [{ text: label }] },
  },
});

const songRow = (title: string, playlistId = "PLtop") => ({
  musicResponsiveListItemRenderer: {
    flexColumns: [
      {
        musicResponsiveListItemFlexColumnRenderer: {
          text: { runs: [{ text: title }] },
        },
      },
    ],
    overlay: {
      musicItemThumbnailOverlayRenderer: {
        content: {
          musicPlayButtonRenderer: {
            playNavigationEndpoint: {
              watchEndpoint: { playlistId },
            },
          },
        },
      },
    },
  },
});

const chartResponse = (items: readonly unknown[] = [songRow("Song")]) => ({
  contents: {
    singleColumnBrowseResultsRenderer: {
      tabs: [
        {
          tabRenderer: {
            content: {
              sectionListRenderer: {
                contents: [
                  {
                    musicShelfRenderer: {
                      contents: items,
                      subheaders: [
                        {
                          musicSideAlignedItemRenderer: {
                            startItems: [
                              {
                                musicSortFilterButtonRenderer: {
                                  menu: {
                                    musicMultiSelectMenuRenderer: {
                                      options: [
                                        menuOption("k-jp", "Japan"),
                                        menuOption("k-us", "United States"),
                                        menuOption("k-zz", "Global"),
                                        menuOption("k-after", "Australia"),
                                        menuOption("k-ar", "Argentina"),
                                      ],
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
                    musicCarouselShelfRenderer: {
                      contents: [
                        {
                          musicTwoRowItemRenderer: {
                            title: { runs: [{ text: "Trending 20 Japan" }] },
                            navigationEndpoint: {
                              browseEndpoint: {
                                browseId: "VLOLAK5uy_trending",
                              },
                            },
                          },
                        },
                        {
                          musicTwoRowItemRenderer: {
                            title: { runs: [{ text: "Top 100 Music Videos" }] },
                            navigationEndpoint: {
                              browseEndpoint: { browseId: "VLPLvideos" },
                            },
                          },
                        },
                      ],
                      header: {
                        musicCarouselShelfBasicHeaderRenderer: {
                          title: { runs: [{ text: "Video charts" }] },
                        },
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
  frameworkUpdates: {
    entityBatchUpdate: {
      mutations: [
        {
          entityKey: "k-jp",
          payload: { musicFormBooleanChoice: { opaqueToken: "JP" } },
        },
        {
          entityKey: "k-us",
          payload: { musicFormBooleanChoice: { opaqueToken: "US" } },
        },
        {
          entityKey: "k-zz",
          payload: { musicFormBooleanChoice: { opaqueToken: "ZZ" } },
        },
        {
          entityKey: "k-after",
          payload: { musicFormBooleanChoice: { opaqueToken: "AU" } },
        },
        {
          entityKey: "k-ar",
          payload: { musicFormBooleanChoice: { opaqueToken: "AR" } },
        },
      ],
    },
  },
});

describe("country chart parsing", () => {
  it("reads the country menu from form choices and keeps Global first", () => {
    expect(parseCountryOptions(chartResponse())).toStrictEqual([
      { label: "Global", value: "ZZ" },
      { label: "Argentina", value: "AR" },
      { label: "Australia", value: "AU" },
      { label: "Japan", value: "JP" },
      { label: "United States", value: "US" },
    ]);
    expect(CHART_COUNTRY_OPTIONS[0]).toMatchObject({ value: "AE" });
  });

  it("extracts top songs, their playlist id and the country's trending playlist", () => {
    const parsed = parseChartResponse(chartResponse());

    expect(parsed.topSongs?.items).toHaveLength(1);
    expect(parsed.topSongs?.playlistId).toBe("PLtop");
    expect(parsed.trendingPlaylistId).toBe("VLOLAK5uy_trending");
  });

  it("marks top songs unavailable when the shelf came back empty", () => {
    const parsed = parseChartResponse(chartResponse([]));

    expect(parsed.topSongs).toBeUndefined();
    expect(parsed.trendingPlaylistId).toBe("VLOLAK5uy_trending");
  });

  it("finds no trending playlist for Global", () => {
    const parsed = parseChartResponse({
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicCarouselShelfRenderer: {
                          contents: [
                            {
                              musicTwoRowItemRenderer: {
                                title: {
                                  runs: [
                                    { text: "Top 100 Music Videos Global" },
                                  ],
                                },
                                navigationEndpoint: {
                                  browseEndpoint: { browseId: "VLPLglobal" },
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

    expect(parsed.trendingPlaylistId).toBeUndefined();
  });

  it("finds the Top 100 Songs playlist card and ignores Shorts and video charts", () => {
    const parsed = parseChartResponse({
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        musicCarouselShelfRenderer: {
                          contents: [
                            {
                              musicTwoRowItemRenderer: {
                                title: {
                                  runs: [{ text: "Trending 20 Japan" }],
                                },
                                navigationEndpoint: {
                                  browseEndpoint: {
                                    browseId: "VLOLAK5uy_trending",
                                  },
                                },
                              },
                            },
                            {
                              musicTwoRowItemRenderer: {
                                title: {
                                  runs: [
                                    {
                                      text: "Daily Top Songs on Shorts - Japan",
                                    },
                                  ],
                                },
                                navigationEndpoint: {
                                  browseEndpoint: { browseId: "VLPLshorts" },
                                },
                              },
                            },
                            {
                              musicTwoRowItemRenderer: {
                                title: {
                                  runs: [
                                    { text: "Top 100 Music Videos Japan" },
                                  ],
                                },
                                navigationEndpoint: {
                                  browseEndpoint: { browseId: "VLPLvideos" },
                                },
                              },
                            },
                            {
                              musicTwoRowItemRenderer: {
                                title: {
                                  runs: [{ text: "Top 100 Songs Japan" }],
                                },
                                navigationEndpoint: {
                                  browseEndpoint: { browseId: "VLPLsongs" },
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

    expect(parsed.topSongsPlaylistId).toBe("VLPLsongs");
    expect(parsed.trendingPlaylistId).toBe("VLOLAK5uy_trending");
  });

  it("normalises playlist rows into the Explore carousel's row shape", () => {
    const rows = normalizePlaylistRows([
      {
        musicResponsiveListItemRenderer: {
          fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: {} }],
          flexColumnDisplayStyle: undefined,
          flexColumns: [],
          itemHeight: undefined,
          multiSelectCheckbox: {},
        },
      },
    ]);
    const [first] = rows;
    if (
      first === undefined ||
      !isRecord(first) ||
      !isRecord(first.musicResponsiveListItemRenderer)
    ) {
      throw new Error("normalizePlaylistRows lost the row renderer");
    }
    const renderer = first.musicResponsiveListItemRenderer;

    expect(renderer.fixedColumns).toBeUndefined();
    expect(renderer.multiSelectCheckbox).toBeUndefined();
    expect(renderer.flexColumnDisplayStyle).toBe(
      "MUSIC_RESPONSIVE_LIST_ITEM_FLEX_COLUMN_DISPLAY_STYLE_TWO_LINE_STACK"
    );
    expect(renderer.itemHeight).toBe(
      "MUSIC_RESPONSIVE_LIST_ITEM_HEIGHT_MEDIUM_COMPACT"
    );
  });

  it("reads playlist rows from a chart playlist response", () => {
    const rows = parsePlaylistItems({
      contents: {
        twoColumnBrowseResultsRenderer: {
          secondaryContents: {
            sectionListRenderer: {
              contents: [
                {
                  musicPlaylistShelfRenderer: {
                    contents: [songRow("Trending Song", "OLAK5uy_trending")],
                  },
                },
              ],
            },
          },
        },
      },
    });

    expect(rows).toHaveLength(1);
  });
});
