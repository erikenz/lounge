import { describe, expect, it } from "vitest";

import { parsePlaylistId, parsePlaylistPage } from "./playlist";

const lockupRow = (
  videoId: string,
  title: string,
  author: string,
  duration: string
) => ({
  lockupViewModel: {
    contentId: videoId,
    contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
    contentImage: {
      thumbnailViewModel: {
        overlays: [
          {
            thumbnailBottomOverlayViewModel: {
              badges: [{ thumbnailBadgeViewModel: { text: duration } }],
            },
          },
        ],
      },
    },
    metadata: {
      lockupMetadataViewModel: {
        metadata: {
          contentMetadataViewModel: {
            metadataRows: [{ metadataParts: [{ text: { content: author } }] }],
          },
        },
        title: { content: title },
      },
    },
  },
});

describe("playlist parsing", () => {
  it("parses playlist URLs and raw ids", () => {
    expect(parsePlaylistId("PLabc12345678")).toBe("PLabc12345678");
    expect(
      parsePlaylistId("https://music.youtube.com/playlist?list=PLxyz98765432")
    ).toBe("PLxyz98765432");
    expect(
      parsePlaylistId(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc12345678"
      )
    ).toBe("PLabc12345678");
    expect(
      parsePlaylistId("https://example.com/playlist?list=PLabc12345678")
    ).toBeUndefined();
    expect(parsePlaylistId("")).toBeUndefined();
    expect(parsePlaylistId("short")).toBeUndefined();
  });

  it("parses YouTube playlist video renderers and a continuation", () => {
    const data = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        playlistVideoListRenderer: {
                          contents: [
                            {
                              playlistVideoRenderer: {
                                lengthText: { simpleText: "3:45" },
                                shortBylineText: {
                                  runs: [{ text: "Artist" }],
                                },
                                title: { runs: [{ text: "Song one" }] },
                                videoId: "video001",
                              },
                            },
                            {
                              continuationItemRenderer: {
                                continuationCommand: { token: "CONT" },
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
    };
    const parsed = parsePlaylistPage(data);

    expect(parsed.entries).toStrictEqual([
      {
        author: "Artist",
        durationSeconds: 225,
        title: "Song one",
        videoId: "video001",
      },
    ]);
    expect(parsed.continuation).toBe("CONT");
  });

  it("parses newer lockup playlist rows and nested continuation tokens", () => {
    const data = {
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
                            lockupRow(
                              "video003",
                              "Lockup song",
                              "Lockup artist",
                              "5:12"
                            ),
                            {
                              lockupViewModel: {
                                contentId: "playlist004",
                                contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST",
                              },
                            },
                            {
                              continuationItemViewModel: {
                                continuationCommand: {
                                  innertubeCommand: {
                                    continuationCommand: { token: "NEXT" },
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
              },
            },
          ],
        },
      },
    };
    const parsed = parsePlaylistPage(data);

    expect(parsed.entries).toStrictEqual([
      {
        author: "Lockup artist",
        durationSeconds: 312,
        title: "Lockup song",
        videoId: "video003",
      },
    ]);
    expect(parsed.continuation).toBe("NEXT");
  });

  it("parses YouTube Music responsive items", () => {
    const data = {
      continuationContents: {
        musicPlaylistShelfContinuation: {
          contents: [
            {
              musicResponsiveListItemRenderer: {
                flexColumns: [
                  {
                    musicResponsiveListItemFlexColumnRenderer: {
                      text: { runs: [{ text: "Track" }] },
                    },
                  },
                  {
                    musicResponsiveListItemFlexColumnRenderer: {
                      text: { runs: [{ text: "Artist" }] },
                    },
                  },
                ],
                fixedColumns: [
                  {
                    musicResponsiveListItemFixedColumnRenderer: {
                      text: { simpleText: "4:05" },
                    },
                  },
                ],
                playlistItemData: { videoId: "video002" },
              },
            },
          ],
        },
      },
    };

    expect(parsePlaylistPage(data).entries).toStrictEqual([
      {
        author: "Artist",
        durationSeconds: 245,
        title: "Track",
        videoId: "video002",
      },
    ]);
  });
});
