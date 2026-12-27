import { Script } from "node:vm";

import { YOUTUBE_SELECTORS } from "@lounge/core";
import { describeSettings } from "@lounge/plugin-kit";
import { describe, expect, it } from "vitest";

import plugin from "./index";
import { renderStatsScript } from "./script";
import {
  discogsSearchUrl,
  formatStatNumber,
  itunesSearchUrl,
  lastFmUrl,
  mergeSubgenres,
  musicBrainzLookupUrl,
  musicBrainzSearchUrl,
  parseCount,
  parseDiscogsStyles,
  parseItunesGenre,
  parseLastFmStats,
  parseMusicBrainzRecordingIds,
  parseMusicBrainzSubgenres,
  parseWikipediaGenres,
  parseWikipediaPageTitle,
  parseYouTubeStats,
  wikipediaParseUrl,
  wikipediaSearchUrl,
} from "./stats";

describe("stats-for-nerds parsers", () => {
  it("parses counts written as numbers or formatted text", () => {
    expect(parseCount(42)).toBe(42);
    expect(parseCount("3,400,000")).toBe(3_400_000);
    expect(parseCount("")).toBeNull();
    expect(parseCount(null)).toBeNull();
  });

  it("reads viewCount from a player response", () => {
    expect(
      parseYouTubeStats({
        videoDetails: { videoId: "v1", viewCount: "123456" },
      })
    ).toStrictEqual({ viewCount: 123_456 });
    expect(parseYouTubeStats({})).toStrictEqual({ viewCount: null });
  });

  it("reads genre tags and counters from Last.fm", () => {
    expect(
      parseLastFmStats({
        track: {
          listeners: "5000",
          playcount: "12000",
          toptags: {
            tag: [{ name: "rock" }, { name: "nu metal" }],
          },
        },
      })
    ).toStrictEqual({
      listeners: 5000,
      playcount: 12_000,
      tags: ["rock", "nu metal"],
    });
  });

  it("surfaces Last.fm errors", () => {
    expect(
      parseLastFmStats({ error: 6, message: "Track not found" })
    ).toStrictEqual({
      error: "Track not found",
      listeners: null,
      playcount: null,
      tags: [],
    });
  });

  it("builds a URL-encoded Last.fm request", () => {
    const url = new URL(lastFmUrl("key", "Artist & Co", "Song / One"));

    expect(url.origin).toBe("https://ws.audioscrobbler.com");
    expect(url.searchParams.get("method")).toBe("track.getInfo");
    expect(url.searchParams.get("artist")).toBe("Artist & Co");
    expect(url.searchParams.get("track")).toBe("Song / One");
    expect(url.searchParams.get("api_key")).toBe("key");
  });

  it("formats counts with dot thousands separators", () => {
    expect(formatStatNumber(109_101_474)).toBe("109.101.474");
    expect(formatStatNumber(999)).toBe("999");
    expect(formatStatNumber(0)).toBe("0");
  });

  it("parses the genre from a matching iTunes result only", () => {
    expect(
      parseItunesGenre(
        {
          results: [
            {
              artistName: "Someone Else",
              primaryGenreName: "Pop",
              trackName: "Numb",
            },
            {
              artistName: "LINKIN PARK",
              primaryGenreName: "Hard Rock",
              trackName: "Numb",
            },
          ],
        },
        "Numb",
        "Linkin Park"
      )
    ).toBe("Hard Rock");
    expect(
      parseItunesGenre(
        {
          results: [
            {
              artistName: "Nobody",
              primaryGenreName: "Pop",
              trackName: "Numb",
            },
          ],
        },
        "Numb",
        "Linkin Park"
      )
    ).toBeNull();
  });

  it("builds a keyless iTunes Search request", () => {
    const url = new URL(itunesSearchUrl("Linkin Park", "Numb"));

    expect(url.origin).toBe("https://itunes.apple.com");
    expect(url.searchParams.get("term")).toBe("Linkin Park Numb");
    expect(url.searchParams.get("entity")).toBe("song");
  });

  it("builds MusicBrainz search and lookup requests", () => {
    const search = new URL(musicBrainzSearchUrl('Artist "X"', 'Song "Y"'));

    expect(search.origin).toBe("https://musicbrainz.org");
    expect(search.pathname).toBe("/ws/2/recording/");
    expect(search.searchParams.get("fmt")).toBe("json");
    expect(search.searchParams.get("query")).toBe(
      'recording:"Song \\"Y\\"" AND artist:"Artist \\"X\\""'
    );

    const lookup = new URL(musicBrainzLookupUrl("abc-123"));

    expect(lookup.pathname).toBe("/ws/2/recording/abc-123");
    expect(lookup.searchParams.get("inc")).toBe("genres+tags");
  });

  it("picks and ranks matching MusicBrainz recordings", () => {
    const data = {
      recordings: [
        {
          "artist-credit": [{ name: "Linkin Park" }],
          disambiguation: "part of a DJ-mix",
          id: "megamix",
          releases: [{ date: "2015-01-01" }],
          title: "Numb",
        },
        {
          "artist-credit": [{ name: "Linkin Park" }],
          disambiguation: "karaoke",
          id: "karaoke",
          releases: [{ date: "2011-01-01" }],
          title: "Numb",
        },
        {
          "artist-credit": [{ name: "Linkin Park" }],
          id: "later",
          releases: [{ date: "2012-01-01" }],
          title: "Numb",
        },
        {
          "artist-credit": [{ name: "Linkin Park" }],
          id: "original",
          releases: [{ date: "2003-10-01" }],
          title: "Numb",
        },
        {
          "artist-credit": [{ name: "Someone Else" }],
          id: "wrong",
          title: "Numb",
        },
      ],
    };

    expect(
      parseMusicBrainzRecordingIds(data, "Numb", "Linkin Park")
    ).toStrictEqual(["original", "later"]);
    expect(parseMusicBrainzRecordingIds(data, "Numb", "Nobody")).toStrictEqual(
      []
    );
  });

  it("merges MusicBrainz genres and ranked tags into subgenres", () => {
    expect(
      parseMusicBrainzSubgenres({
        genres: [{ count: 1, name: "alternative rock" }],
        tags: [
          { count: 10, name: "seen live" },
          { count: 5, name: "nu metal" },
          { count: 4, name: "alternative rock" },
          { count: 2, name: "rap rock" },
        ],
      })
    ).toStrictEqual(["alternative rock", "nu metal", "rap rock"]);
    expect(parseMusicBrainzSubgenres({})).toStrictEqual([]);
  });

  it("builds a Discogs search request and reads styles", () => {
    const url = new URL(discogsSearchUrl("Linkin Park", "Numb"));

    expect(url.origin).toBe("https://api.discogs.com");
    expect(url.pathname).toBe("/database/search");
    expect(url.searchParams.get("artist")).toBe("Linkin Park");
    expect(url.searchParams.get("track")).toBe("Numb");
    expect(url.searchParams.get("type")).toBe("release");

    expect(
      parseDiscogsStyles({
        results: [
          { style: [] },
          { style: ["Nu Metal", "Rap Metal", "nu metal"] },
        ],
      })
    ).toStrictEqual(["Nu Metal", "Rap Metal"]);
    expect(parseDiscogsStyles({ results: [] })).toStrictEqual([]);
  });

  it("builds Wikipedia search and parse requests and matches the song page", () => {
    const search = new URL(
      wikipediaSearchUrl("Shakira feat. Wyclef Jean", "Hips Don't Lie")
    );

    expect(search.origin).toBe("https://en.wikipedia.org");
    expect(search.searchParams.get("action")).toBe("query");
    expect(search.searchParams.get("list")).toBe("search");
    expect(search.searchParams.get("srsearch")).toBe(
      "Hips Don't Lie Shakira feat. Wyclef Jean song"
    );

    const parse = new URL(wikipediaParseUrl("Hips Don't Lie"));

    expect(parse.searchParams.get("action")).toBe("parse");
    expect(parse.searchParams.get("page")).toBe("Hips Don't Lie");
    expect(parse.searchParams.get("section")).toBe("0");

    expect(
      parseWikipediaPageTitle(
        {
          query: {
            search: [
              { snippet: "Someone else", title: "Other song" },
              {
                snippet: "A song by Shakira, featuring Wyclef Jean",
                title: "Hips Don't Lie",
              },
            ],
          },
        },
        "Hips Don't Lie",
        "Shakira feat. Wyclef Jean"
      )
    ).toBe("Hips Don't Lie");
    expect(
      parseWikipediaPageTitle(
        {
          query: {
            search: [
              { snippet: "A song by Someone Else", title: "Hips Don't Lie" },
            ],
          },
        },
        "Hips Don't Lie",
        "Shakira"
      )
    ).toBeNull();
    expect(
      parseWikipediaPageTitle(
        {
          query: {
            search: [
              {
                snippet:
                  '&quot;<span class="searchmatch">Back</span> to December&quot; is a song by <span class="searchmatch">Taylor</span> <span class="searchmatch">Swift</span>',
                title: "Back to December",
              },
            ],
          },
        },
        "Back to December",
        "Taylor Swift"
      )
    ).toBe("Back to December");
  });

  it("parses Wikipedia infobox genres", () => {
    expect(
      parseWikipediaGenres({
        parse: {
          wikitext: {
            "*": "{{Infobox song\n| name = Back to December\n| genre = * [[Country pop]]\n| length = 4:53\n}}",
          },
        },
      })
    ).toStrictEqual(["Country pop"]);

    expect(
      parseWikipediaGenres({
        parse: {
          wikitext: {
            "*": "{{Infobox song\n| genre = {{hlist|[[Latin pop]]<ref name=RS>{{Cite web|title=Review}}</ref>|[[reggaeton]]|[[Salsa music|salsa]]}}\n| length = 3:38\n}}",
          },
        },
      })
    ).toStrictEqual(["Latin pop", "reggaeton", "salsa"]);

    expect(
      parseWikipediaGenres({
        parse: {
          wikitext: {
            "*": "{{Infobox song\n| genre = {{flatlist|\n* [[Alternative rock]]\n* [[Nu metal]]\n}}\n| length = 3:07\n}}",
          },
        },
      })
    ).toStrictEqual(["Alternative rock", "Nu metal"]);

    expect(parseWikipediaGenres({})).toStrictEqual([]);
  });

  it("merges subgenres in source order and caps the list", () => {
    expect(
      mergeSubgenres(
        ["Nu Metal", "Rap Metal"],
        ["nu metal", "Alternative Metal", "Rock"]
      )
    ).toStrictEqual(["Nu Metal", "Rap Metal", "Alternative Metal", "Rock"]);
    expect(
      mergeSubgenres(Array.from({ length: 10 }, (_, index) => `style ${index}`))
    ).toHaveLength(8);
  });
});

describe("stats-for-nerds definition", () => {
  it("declares injection and the external source settings", () => {
    expect(plugin.id).toBe("stats-for-nerds");
    expect(plugin.config?.schema?.safeParse({})).toStrictEqual({
      data: { discogsToken: "", lastFmApiKey: "" },
      success: true,
    });
    expect(describeSettings(plugin)?.injectsIntoPage).toBe(true);
    expect(describeSettings(plugin)?.fields).toStrictEqual([
      {
        key: "lastFmApiKey",
        label: "Last.fm API key (optional; Pro required for Last.fm stats)",
        type: "string",
      },
      {
        key: "discogsToken",
        label: "Discogs token (optional; adds subgenre styles)",
        type: "string",
      },
    ]);
  });
});

describe("stats-for-nerds script", () => {
  it("builds a self-contained overlay script", () => {
    const script = renderStatsScript({
      author: "Artist",
      genre: "Hard Rock",
      lastFm: { listeners: 5000, playcount: 12_000, tags: ["rock"] },
      lastFmStatus: "",
      subgenres: ["nu metal", "alternative metal"],
      title: "Song",
      videoId: "v1",
      viewCount: 123_456,
    });

    expect(script).toContain("lounge-stats-overlay");
    expect(script).toContain("Dropped frames");
    expect(script).toContain("Subgenres");
    expect(script).toContain('"subgenres":["nu metal","alternative metal"]');
    expect(script).toContain(YOUTUBE_SELECTORS.music.playerBarMenuFallbacks[0]);
    expect(script).toContain("formatStatNumber");
    expect(script).toContain("stopPropagation");
    expect(script).toContain("preventDefault");
    expect(script).not.toContain("Add a Last.fm API key");
    expect(() => new Script(script)).not.toThrow();
  });

  it("shows a loading placeholder while subgenres are pending", () => {
    const script = renderStatsScript({
      author: "Artist",
      genre: "Rock",
      lastFm: null,
      lastFmStatus: "",
      subgenres: null,
      title: "Song",
      videoId: "v1",
      viewCount: 1,
    });

    expect(script).toContain('"subgenres":null');
    expect(script).toContain('"Loading…"');
  });
});
