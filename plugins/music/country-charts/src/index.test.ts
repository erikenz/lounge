import { setTimeout as delay } from "node:timers/promises";
import { Script } from "node:vm";

import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import { createDefinition } from "./index";
import {
  renderCountryChartsScript,
  renderCountryChartsTeardownScript,
} from "./script";
import { createTestContext } from "./test-support";

const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 1000
): Promise<void> => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error("timed out waiting for an injected script");
    }
    // oxlint-disable-next-line no-await-in-loop -- the injection is asynchronous; one short tick per poll keeps the test deterministic.
    await delay(5);
  }
};

const jsonResponse = (body: unknown): Response => Response.json(body);

const chartBody = (country: string) => ({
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
                      contents: [
                        {
                          musicResponsiveListItemRenderer: {
                            flexColumns: [
                              {
                                musicResponsiveListItemFlexColumnRenderer: {
                                  text: {
                                    runs: [
                                      {
                                        text:
                                          country === "JP"
                                            ? "Japanese Song"
                                            : "Other Song",
                                      },
                                    ],
                                  },
                                },
                              },
                            ],
                            overlay: {
                              musicItemThumbnailOverlayRenderer: {
                                content: {
                                  musicPlayButtonRenderer: {
                                    playNavigationEndpoint: {
                                      watchEndpoint: {
                                        playlistId: "PLtop-songs",
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      ],
                      subheaders: [
                        {
                          musicSideAlignedItemRenderer: {
                            startItems: [
                              {
                                musicSortFilterButtonRenderer: {
                                  menu: {
                                    musicMultiSelectMenuRenderer: {
                                      options: [
                                        {
                                          musicMultiSelectMenuItemRenderer: {
                                            formItemEntityKey: "k-jp",
                                            title: {
                                              runs: [{ text: "Japan" }],
                                            },
                                          },
                                        },
                                        {
                                          musicMultiSelectMenuItemRenderer: {
                                            formItemEntityKey: "k-zz",
                                            title: {
                                              runs: [{ text: "Global" }],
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
                      ],
                    },
                  },
                  {
                    musicCarouselShelfRenderer: {
                      header: {
                        musicCarouselShelfBasicHeaderRenderer: {
                          title: { runs: [{ text: "Video charts" }] },
                        },
                      },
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
  frameworkUpdates: {
    entityBatchUpdate: {
      mutations: [
        {
          entityKey: "k-jp",
          payload: { musicFormBooleanChoice: { opaqueToken: "JP" } },
        },
        {
          entityKey: "k-zz",
          payload: { musicFormBooleanChoice: { opaqueToken: "ZZ" } },
        },
      ],
    },
  },
});

const playlistBody = {
  contents: {
    twoColumnBrowseResultsRenderer: {
      secondaryContents: {
        sectionListRenderer: {
          contents: [
            {
              musicPlaylistShelfRenderer: {
                contents: [
                  {
                    musicResponsiveListItemRenderer: {
                      flexColumns: [
                        {
                          musicResponsiveListItemFlexColumnRenderer: {
                            text: {
                              runs: [{ text: "Trending Japanese Song" }],
                            },
                          },
                        },
                      ],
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
};

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }
  return input.url;
};

const requestBody = (init?: RequestInit): string =>
  typeof init?.body === "string" ? init.body : "{}";

const fakeFetch = (requests: unknown[]): typeof fetch => {
  const fetchImpl = (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Response => {
    const url = requestUrl(input);
    const body = JSON.parse(requestBody(init)) as {
      readonly browseId?: string;
      readonly formData?: { readonly selectedValues?: string[] };
    };
    requests.push({ body, url });
    if (body.browseId === "FEmusic_charts") {
      return jsonResponse(
        chartBody(body.formData?.selectedValues?.[0] ?? "default")
      );
    }
    if (body.browseId === "VLOLAK5uy_trending") {
      return jsonResponse(playlistBody);
    }
    return jsonResponse({});
  };
  return (input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(fetchImpl(input, init));
};

describe("country-charts definition", () => {
  it("declares DOM injection and exposes the country config", () => {
    const definition = createDefinition();

    expect(definition.id).toBe("country-charts");
    expect(definition.name).toBe("Country charts");
    expect(describeSettings(definition)?.injectsIntoPage).toBe(true);
    expect(definition.config?.schema.safeParse({}).success).toBe(true);
    expect(definition.config?.schema.safeParse({ country: "JP" }).success).toBe(
      true
    );
    expect(
      definition.config?.schema.safeParse({ country: "japan" }).success
    ).toBe(false);
  });

  it("injects the default selector script and tears it down", async () => {
    const definition = createDefinition({ fetch: fakeFetch([]) });
    const { cleanup, ctx, scripts } = await createTestContext(definition);

    const dispose = definition.component?.(ctx);
    await waitFor(() => scripts.length === 1);

    expect(scripts[0]).toContain("Default (your region)");
    expect(scripts[0]).toContain('"country":""');

    if (typeof dispose === "function") {
      dispose();
    }

    expect(scripts.at(-1)).toContain("__loungeCountryCharts");

    await cleanup();
  });

  it("switches a selected country's shelves and persists the choice", async () => {
    const requests: unknown[] = [];
    const definition = createDefinition({ fetch: fakeFetch(requests) });
    const { cleanup, ctx, scripts } = await createTestContext(definition);

    const dispose = definition.component?.(ctx);
    await waitFor(() => scripts.length === 1);

    definition.handlePanelCommand?.(ctx, "select-country", "JP");
    await waitFor(() => scripts.length === 2);

    expect(scripts[1]).toContain('"country":"JP"');
    expect(scripts[1]).toContain("Japanese Song");
    expect(scripts[1]).toContain("Trending Japanese Song");
    expect(scripts[1]).toContain('"playlistId":"PLtop-songs"');
    expect(scripts[1]).toContain('"playlistId":"OLAK5uy_trending"');
    expect(ctx.get("country")).toBe("JP");

    definition.handlePanelCommand?.(ctx, "select-country", "");
    await waitFor(() => scripts.length === 3);

    expect(scripts[2]).toContain('"country":""');
    expect(scripts[2]).not.toContain("Japanese Song");

    if (typeof dispose === "function") {
      dispose();
    }
    await cleanup();
  });

  it("rejects unknown actions and malformed country codes", async () => {
    const definition = createDefinition({ fetch: fakeFetch([]) });
    const { cleanup, ctx, scripts } = await createTestContext(definition);

    const dispose = definition.component?.(ctx);
    await waitFor(() => scripts.length === 1);

    expect(() => definition.handlePanelCommand?.(ctx, "unknown", "JP")).toThrow(
      /unknown action/u
    );
    expect(() =>
      definition.handlePanelCommand?.(ctx, "select-country", "japan")
    ).toThrow(/two-letter/u);

    if (typeof dispose === "function") {
      dispose();
    }
    await cleanup();
  });
});

describe("country-charts scripts", () => {
  it("renders self-contained install and teardown scripts with escaped payloads", () => {
    const install = renderCountryChartsScript({
      country: "JP",
      options: [{ label: "Japan </script>", value: "JP" }],
      topSongs: { items: [], unavailableMessage: "Top songs not available." },
      trending: { items: [], unavailableMessage: "Trending not available." },
    });
    const teardown = renderCountryChartsTeardownScript();

    expect(install).not.toContain("</script>");
    expect(install).toContain("__loungeCountryCharts");
    expect(install).toContain("Default (your region)");
    expect(teardown).toContain("__loungeCountryCharts");
    expect(() => new Script(install)).not.toThrow();
    expect(() => new Script(teardown)).not.toThrow();
  });
});
