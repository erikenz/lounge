import { describe, expect, it } from "vitest";

import noLyrics from "../../fixtures/browse-lyrics-none.json";
import staticLyrics from "../../fixtures/browse-lyrics-static.json";
import timedLyrics from "../../fixtures/browse-lyrics-timed.json";
import continuationNext from "../../fixtures/next-continuation.json";
import initialNext from "../../fixtures/next-initial.json";
import basicPlayer from "../../fixtures/player-basic.json";
import frameworkUpdatesPlayer from "../../fixtures/player-framework-updates.json";
import transcriptCues from "../../fixtures/transcript-cues.json";
import type { JsonValue } from "../json";
import { MAX_QUEUE_ITEMS } from "../parse/parse-next";
import { createNowPlayingResolver } from "./resolver";
import type { ResolverEffect, VideoEvent } from "./resolver";

const URLs = {
  player: "https://music.youtube.com/youtubei/v1/player?prettyPrint=false",
  heartbeat:
    "https://music.youtube.com/youtubei/v1/player/heartbeat?prettyPrint=false",
  next: "https://music.youtube.com/youtubei/v1/next?prettyPrint=false",
  continuation:
    "https://music.youtube.com/youtubei/v1/next?prettyPrint=false&continuation=abc123",
  browse: "https://music.youtube.com/youtubei/v1/browse?prettyPrint=false",
  lyrics: "https://music.youtube.com/youtubei/v1/get_lyrics?prettyPrint=false",
  transcript:
    "https://music.youtube.com/youtubei/v1/get_transcript?prettyPrint=false",
};

type EffectType = ResolverEffect["type"];

const ofType = <T extends EffectType>(
  effects: readonly ResolverEffect[],
  type: T
): Extract<ResolverEffect, { type: T }>[] =>
  effects.filter(
    (effect): effect is Extract<ResolverEffect, { type: T }> =>
      effect.type === type
  );

const response = (
  endpoint: "player" | "next" | "browse" | "get_lyrics" | "get_transcript",
  url: string,
  payload: JsonValue,
  requestId = `${endpoint}-1`
) => ({ endpoint, requestId, url, responseJson: payload });

/** The two endpoints that answer with a lyrics surface. */
const lyricsRequest = (
  requestId: string,
  endpoint: "browse" | "get_lyrics" = "get_lyrics"
) => ({
  endpoint,
  requestId,
  url: endpoint === "browse" ? URLs.browse : URLs.lyrics,
});

const lyricsResponse = (
  requestId: string,
  endpoint: "browse" | "get_lyrics" = "get_lyrics",
  payload: JsonValue = timedLyrics
) =>
  response(
    endpoint,
    endpoint === "browse" ? URLs.browse : URLs.lyrics,
    payload,
    requestId
  );

/** A forward skip, as the heartbeat reports it once audio has moved. */
const heartbeat = (videoId: string, requestId = "heartbeat-2") => ({
  endpoint: "heartbeat" as const,
  requestId,
  url: URLs.heartbeat,
  requestJson: { videoId, sequenceNumber: 2 },
});

const play = (freshStart: boolean, at = 1): VideoEvent => ({
  type: "play",
  at,
  currentTime: freshStart ? 0 : 12,
  paused: false,
  freshStart,
});

const loadedMetadata = (duration: number, at = 2): VideoEvent => ({
  type: "loadedmetadata",
  at,
  duration,
});

const transcriptRequest = (requestId: string) => ({
  endpoint: "get_transcript" as const,
  requestId,
  url: URLs.transcript,
});

const transcript = (requestId = "transcript-1") =>
  response("get_transcript", URLs.transcript, transcriptCues, requestId);

const timedLineTexts = (effects: readonly ResolverEffect[]): string[] => {
  const lyrics = ofType(effects, "lyrics")[0]?.lyrics;
  return lyrics?.kind === "timed" ? lyrics.lines.map((line) => line.text) : [];
};

const playerFact = (videoId: string, lengthSeconds: number): JsonValue => ({
  playerResponse: {
    videoDetails: {
      author: "Example Artist",
      lengthSeconds,
      title: `Song ${videoId}`,
      videoId,
    },
  },
});

const createAnchored = () => {
  const resolver = createNowPlayingResolver();
  resolver.handleResponse(response("player", URLs.player, basicPlayer));
  resolver.handleResponse(response("next", URLs.next, initialNext));
  return resolver;
};

describe("now-playing resolver: identity", () => {
  it("anchors initial playback on the first item of a non-continuation response", () => {
    const resolver = createNowPlayingResolver();
    resolver.handleResponse(response("player", URLs.player, basicPlayer));
    const effects = resolver.handleResponse(
      response("next", URLs.next, initialNext)
    );

    const tracks = ofType(effects, "track");

    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.reason).toBe("queue-anchor");
    expect(tracks[0]?.track.videoId).toBe("dQw4w9WgXcQ");
    expect(ofType(effects, "queue")[0]?.queue).toHaveLength(3);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("never treats a player response as now playing", () => {
    const resolver = createNowPlayingResolver();
    const effects = resolver.handleResponse(
      response("player", URLs.player, basicPlayer)
    );

    expect(ofType(effects, "track")).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBeNull();
    expect(
      resolver.getRecentTracks().get("dQw4w9WgXcQ")?.track.lengthSeconds
    ).toBe(213);
  });

  it("does not re-anchor from later next responses once a track is known", () => {
    const resolver = createAnchored();
    const effects = resolver.handleResponse(
      response("next", URLs.next, initialNext)
    );

    expect(effects).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("resolves a forward skip from duration alone, before any heartbeat", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );

    expect(
      ofType(resolver.handleVideoEvent(play(true)), "track")
    ).toStrictEqual([]);

    const effects = resolver.handleVideoEvent(loadedMetadata(185));

    const tracks = ofType(effects, "track");

    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.reason).toBe("duration-match");
    expect(tracks[0]?.track.videoId).toBe("kXYiU_JCYtU");
    expect(resolver.getCurrentVideoId()).toBe("kXYiU_JCYtU");
  });

  it("resolves a backward skip from duration alone", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );
    resolver.handleVideoEvent(play(true));
    resolver.handleVideoEvent(loadedMetadata(185));

    expect(resolver.getCurrentVideoId()).toBe("kXYiU_JCYtU");

    resolver.handleVideoEvent(play(true, 100));
    const effects = resolver.handleVideoEvent(loadedMetadata(213, 101));

    expect(ofType(effects, "track")[0]?.track.videoId).toBe("dQw4w9WgXcQ");
    expect(ofType(effects, "track")[0]?.reason).toBe("duration-match");
  });

  it("treats a repeat restart of the same track as no switch", () => {
    const resolver = createAnchored();
    resolver.handleVideoEvent(play(true));

    expect(
      ofType(resolver.handleVideoEvent(loadedMetadata(213)), "track")
    ).toStrictEqual([]);

    resolver.handleVideoEvent(play(true, 200));

    expect(
      ofType(resolver.handleVideoEvent(loadedMetadata(213, 201)), "track")
    ).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("ignores prefetched facts whose duration does not match the element", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );

    resolver.handleVideoEvent(play(true));

    expect(resolver.handleVideoEvent(loadedMetadata(213, 3))).toHaveLength(2);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("does not switch when duration matches two prefetched neighbours", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, playerFact("prefetch-a", 200), "p-a")
    );
    resolver.handleResponse(
      response("player", URLs.player, playerFact("prefetch-b", 200), "p-b")
    );

    const effects = resolver.handleVideoEvent({
      type: "seeked",
      at: 3,
      currentTime: 0,
      duration: 200,
      paused: false,
    });

    expect(ofType(effects, "track")).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("waits for more information when the duration matches nothing yet", () => {
    const resolver = createAnchored();

    resolver.handleVideoEvent(play(true));

    expect(
      ofType(resolver.handleVideoEvent(loadedMetadata(999, 3)), "track")
    ).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");

    // The fact arrives late; the next event resolves the pending match.
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );

    expect(
      ofType(resolver.handleVideoEvent(loadedMetadata(185, 4)), "track")[0]
        ?.track.videoId
    ).toBe("kXYiU_JCYtU");
  });

  it("switches after a page reload that swallowed the play event", () => {
    const resolver = createAnchored();

    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");

    // The reloaded page fetches the new track's player response.
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );

    // The renderer hooks the element after playback started, so neither `play`
    // nor `freshStart` ever arrives: only the position and the duration do.
    resolver.handleVideoEvent(loadedMetadata(185, 3));
    const effects = resolver.handleVideoEvent({
      type: "timeupdate",
      at: 4,
      currentTime: 0.15,
      duration: 185,
      paused: false,
    });

    const tracks = ofType(effects, "track");

    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.reason).toBe("duration-match");
    expect(tracks[0]?.track.videoId).toBe("kXYiU_JCYtU");
    expect(resolver.getCurrentVideoId()).toBe("kXYiU_JCYtU");
  });

  it("does not read a paused element at position zero as a fresh start", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );

    // A page that loads paused carries no evidence that another track started.
    const effects = resolver.handleVideoEvent({
      type: "timeupdate",
      at: 3,
      currentTime: 0,
      duration: 185,
      paused: true,
    });

    expect(ofType(effects, "track")).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });
});

describe("now-playing resolver: heartbeat authority", () => {
  it("switches on a heartbeat body reporting different audio", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );

    const effects = resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "hb-1",
      url: URLs.heartbeat,
      requestJson: { videoId: "kXYiU_JCYtU", sequenceNumber: 2 },
    });

    const tracks = ofType(effects, "track");

    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.reason).toBe("heartbeat");
    expect(tracks[0]?.track.videoId).toBe("kXYiU_JCYtU");
  });

  it("does not switch when the heartbeat agrees with the current track", () => {
    const resolver = createAnchored();
    const effects = resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "hb-1",
      url: URLs.heartbeat,
      requestJson: { videoId: "dQw4w9WgXcQ", sequenceNumber: 7 },
    });

    expect(effects).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("ignores videoId bodies on requests that are not heartbeats", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );

    const effects = resolver.handleRequest({
      endpoint: "player",
      requestId: "player-2",
      url: URLs.player,
      requestJson: { videoId: "kXYiU_JCYtU" },
    });

    expect(effects).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("ignores heartbeats for videos it has no facts about", () => {
    const resolver = createAnchored();
    const effects = resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "hb-1",
      url: URLs.heartbeat,
      requestJson: { videoId: "unknown-video", sequenceNumber: 1 },
    });

    expect(effects).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("a heartbeat cancels a pending, now-stale duration match", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );
    resolver.handleVideoEvent(play(true));
    resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "hb-1",
      url: URLs.heartbeat,
      requestJson: { videoId: "kXYiU_JCYtU", sequenceNumber: 1 },
    });

    expect(
      ofType(resolver.handleVideoEvent(loadedMetadata(213, 3)), "track")
    ).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBe("kXYiU_JCYtU");
  });
});

describe("now-playing resolver: queue", () => {
  it("appends continuation items without switching tracks", () => {
    const resolver = createAnchored();
    const effects = resolver.handleResponse(
      response("next", URLs.continuation, continuationNext)
    );

    expect(ofType(effects, "track")).toStrictEqual([]);

    const queue = ofType(effects, "queue")[0]?.queue ?? [];

    expect(queue.map((item) => item.videoId)).toStrictEqual([
      "dQw4w9WgXcQ",
      "kXYiU_JCYtU",
      "kJQP7kiw5Fk",
      "fJ9rUzIMcZQ",
      "9bZkp7q19f0",
    ]);
  });

  it("replaces the queue on a non-continuation response", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("next", URLs.continuation, continuationNext)
    );
    const effects = resolver.handleResponse(
      response("next", URLs.next, initialNext)
    );

    expect(ofType(effects, "queue")[0]?.queue).toHaveLength(3);
    expect(ofType(effects, "track")).toStrictEqual([]);
  });

  it("ignores a non-continuation response with no queue items", () => {
    const resolver = createAnchored();
    const populated = resolver.getQueue();

    const effects = resolver.handleResponse(
      response("next", URLs.next, { contents: { sectionListRenderer: {} } })
    );

    // Browsing emits empty queue payloads constantly; none of them may wipe a
    // populated queue or move the anchor.
    expect(effects).toStrictEqual([]);
    expect(resolver.getQueue()).toBe(populated);
    expect(resolver.getQueue()).toHaveLength(3);
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
  });

  it("does not anchor from an empty non-continuation response", () => {
    const resolver = createNowPlayingResolver();

    const effects = resolver.handleResponse(
      response("next", URLs.next, { contents: {} })
    );

    expect(effects).toStrictEqual([]);
    expect(resolver.getQueue()).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBeNull();
  });

  it("caps a huge queue response at the queue limit", () => {
    const resolver = createNowPlayingResolver();
    const contents = Array.from({ length: 500 }, (_, index) => ({
      playlistPanelVideoRenderer: {
        videoId: `cap-${index}`,
        title: { runs: [{ text: `Sample Song ${index}` }] },
      },
    }));

    const effects = resolver.handleResponse(
      response("next", URLs.next, { contents })
    );
    const queue = ofType(effects, "queue")[0]?.queue ?? [];

    expect(queue).toHaveLength(MAX_QUEUE_ITEMS);
    expect(queue[0]?.videoId).toBe("cap-0");
    expect(resolver.getQueue()).toHaveLength(MAX_QUEUE_ITEMS);
  });

  it("does not grow past the queue limit when continuations keep arriving", () => {
    const resolver = createAnchored();
    const contents = Array.from({ length: 500 }, (_, index) => ({
      playlistPanelVideoRenderer: {
        videoId: `more-${index}`,
        title: { runs: [{ text: `Sample Song ${index}` }] },
      },
    }));

    resolver.handleResponse(
      response("next", URLs.continuation, { contents }, "cont-1")
    );
    resolver.handleResponse(
      response("next", URLs.continuation, { contents }, "cont-2")
    );

    const queue = resolver.getQueue();

    expect(queue).toHaveLength(MAX_QUEUE_ITEMS);
    // The head is what is playing / next up, so it is the part that survives.
    expect(queue[0]?.videoId).toBe("dQw4w9WgXcQ");
  });
});

describe("now-playing resolver: lyrics", () => {
  it("emits timed lyrics once", () => {
    const resolver = createNowPlayingResolver();
    const effects = resolver.handleResponse(
      response("browse", URLs.browse, timedLyrics)
    );

    const lyrics = ofType(effects, "lyrics")[0]?.lyrics;

    expect(lyrics?.kind).toBe("timed");

    if (lyrics?.kind !== "timed") {
      return;
    }

    expect(lyrics.lines[0]).toStrictEqual({
      text: "Sample lyric line one",
      startTimeMs: 0,
    });
    expect(
      resolver.handleResponse(response("browse", URLs.browse, timedLyrics))
    ).toStrictEqual([]);
  });

  it("emits static lyrics from get_lyrics when only a description shelf is present", () => {
    const resolver = createNowPlayingResolver();
    const effects = resolver.handleResponse(
      response("get_lyrics", URLs.lyrics, staticLyrics)
    );

    expect(ofType(effects, "lyrics")[0]?.lyrics).toStrictEqual({
      kind: "static",
      text: "Static line one\nStatic line two",
    });
  });

  it("does not turn a browse description shelf into static lyrics", () => {
    const resolver = createNowPlayingResolver();

    expect(
      resolver.handleResponse(response("browse", URLs.browse, staticLyrics))
    ).toStrictEqual([]);
  });

  it("clears lyrics when a get_lyrics response has none", () => {
    const resolver = createNowPlayingResolver();
    resolver.handleResponse(response("get_lyrics", URLs.lyrics, timedLyrics));

    const effects = resolver.handleResponse(
      response("get_lyrics", URLs.lyrics, noLyrics)
    );

    expect(ofType(effects, "lyrics")[0]?.lyrics).toBeNull();
  });

  it("keeps showing lyrics when a browse response has no lyrics renderer", () => {
    const resolver = createNowPlayingResolver();
    resolver.handleResponse(response("browse", URLs.browse, timedLyrics));

    expect(
      resolver.handleResponse(response("browse", URLs.browse, noLyrics))
    ).toStrictEqual([]);
    // Still showing the original timed lyrics: re-applying them is a no-op.
    expect(
      resolver.handleResponse(response("browse", URLs.browse, timedLyrics))
    ).toStrictEqual([]);
  });

  it("treats a browse response with no body as no verdict", () => {
    const resolver = createNowPlayingResolver();
    resolver.handleResponse(response("browse", URLs.browse, timedLyrics));

    expect(
      resolver.handleResponse({
        endpoint: "browse",
        requestId: "browse-missing",
        url: URLs.browse,
      })
    ).toStrictEqual([]);
    expect(
      resolver.handleResponse(response("browse", URLs.browse, timedLyrics))
    ).toStrictEqual([]);
  });

  it("treats a get_lyrics response with no body as no verdict", () => {
    const resolver = createNowPlayingResolver();
    resolver.handleResponse(response("get_lyrics", URLs.lyrics, timedLyrics));

    expect(
      resolver.handleResponse({
        endpoint: "get_lyrics",
        requestId: "lyrics-missing",
        url: URLs.lyrics,
      })
    ).toStrictEqual([]);
    expect(
      resolver.handleResponse(response("get_lyrics", URLs.lyrics, timedLyrics))
    ).toStrictEqual([]);
  });

  it("drops a lyrics response whose request belonged to the previous track", () => {
    const resolver = createAnchored();
    resolver.handleRequest(lyricsRequest("lyrics-1"));
    // The panel was opened for the track that just left; the response lands
    // after the skip, so its lyrics describe a track that is no longer current.
    resolver.handleRequest(heartbeat("kXYiU_JCYtU"));

    expect(resolver.handleResponse(lyricsResponse("lyrics-1"))).toStrictEqual(
      []
    );
  });

  it("drops a browse lyrics payload issued for the previous track", () => {
    const resolver = createAnchored();
    resolver.handleRequest(lyricsRequest("browse-1", "browse"));
    resolver.handleRequest(heartbeat("kXYiU_JCYtU"));

    expect(
      resolver.handleResponse(lyricsResponse("browse-1", "browse", timedLyrics))
    ).toStrictEqual([]);
  });

  it("still applies lyrics requested for the track that is now current", () => {
    const resolver = createAnchored();
    resolver.handleRequest(lyricsRequest("lyrics-1"));
    resolver.handleRequest(heartbeat("kXYiU_JCYtU"));
    resolver.handleRequest(lyricsRequest("lyrics-2"));

    const effects = resolver.handleResponse(lyricsResponse("lyrics-2"));

    expect(ofType(effects, "lyrics")).toHaveLength(1);
  });

  it("applies lyrics again after the stale payload was dropped", () => {
    const resolver = createAnchored();
    resolver.handleRequest(lyricsRequest("lyrics-1"));
    resolver.handleRequest(heartbeat("kXYiU_JCYtU"));

    expect(resolver.handleResponse(lyricsResponse("lyrics-1"))).toStrictEqual(
      []
    );

    const effects = resolver.handleResponse(
      lyricsResponse("lyrics-2", "get_lyrics", staticLyrics)
    );

    expect(ofType(effects, "lyrics")[0]?.lyrics).toStrictEqual({
      kind: "static",
      text: "Static line one\nStatic line two",
    });
  });
});

describe("now-playing resolver: timed lyrics from get_transcript", () => {
  it("upgrades static shelf lyrics to timed ones", () => {
    const resolver = createAnchored();
    resolver.handleResponse(response("get_lyrics", URLs.lyrics, staticLyrics));

    const effects = resolver.handleResponse(transcript());

    expect(timedLineTexts(effects)).toStrictEqual([
      "Line one arrives last",
      "Line two, plain text",
      "Line three arrives first",
    ]);
  });

  it("never lets a later static shelf overwrite timed lyrics", () => {
    const resolver = createAnchored();
    resolver.handleResponse(transcript());

    const effects = resolver.handleResponse(
      response("get_lyrics", URLs.lyrics, staticLyrics)
    );

    expect(effects).toStrictEqual([]);
  });

  it("re-emits identical timed lyrics for a new track", () => {
    const resolver = createAnchored();
    resolver.handleResponse(transcript());
    // Forward skip: the heartbeat reports the next queued track.
    resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "heartbeat-2",
      url: URLs.heartbeat,
      requestJson: { videoId: "kXYiU_JCYtU" },
    });

    expect(
      timedLineTexts(resolver.handleResponse(transcript("transcript-2")))
    ).toStrictEqual([
      "Line one arrives last",
      "Line two, plain text",
      "Line three arrives first",
    ]);
  });

  it("drops a transcript whose request belonged to the previous track", () => {
    const resolver = createAnchored();
    resolver.handleRequest(transcriptRequest("transcript-1"));
    resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "heartbeat-2",
      url: URLs.heartbeat,
      requestJson: { videoId: "kXYiU_JCYtU" },
    });

    expect(resolver.handleResponse(transcript())).toStrictEqual([]);
  });

  it("ignores a transcript while no track is known", () => {
    const resolver = createNowPlayingResolver();

    expect(resolver.handleResponse(transcript())).toStrictEqual([]);
  });

  it("ignores a transcript response that carries no cue", () => {
    const resolver = createAnchored();

    expect(
      resolver.handleResponse(response("get_transcript", URLs.transcript, {}))
    ).toStrictEqual([]);
  });
});

describe("now-playing resolver: playability and playback", () => {
  it("switches to the embedded initial player response when the page id matches", () => {
    const resolver = createNowPlayingResolver();
    const effects = resolver.handleInitialPlayerResponse(
      basicPlayer,
      "dQw4w9WgXcQ"
    );

    expect(ofType(effects, "track")).toHaveLength(1);
    expect(ofType(effects, "track")[0]?.reason).toBe("initial");
    expect(resolver.getCurrentVideoId()).toBe("dQw4w9WgXcQ");
    expect(ofType(effects, "playability")[0]?.playability).toStrictEqual({
      reason: null,
      status: "OK",
    });
  });

  it("ignores an embedded initial player response when the page id does not match", () => {
    const resolver = createNowPlayingResolver();
    const effects = resolver.handleInitialPlayerResponse(
      basicPlayer,
      "kXYiU_JCYtU"
    );

    expect(effects).toStrictEqual([]);
    expect(resolver.getCurrentVideoId()).toBeNull();
  });

  it("never reports playability before a track is known", () => {
    const resolver = createNowPlayingResolver();

    // Facts describe videos, not playback: with no current track there is no
    // app-level status to report yet.
    expect(
      resolver.handleResponse(response("player", URLs.player, basicPlayer))
    ).toStrictEqual([]);
    expect(
      resolver.handleResponse(response("next", URLs.next, initialNext))
    ).toContainEqual({
      playability: { status: "OK", reason: null },
      type: "playability",
    });
  });

  it("stores a prefetch for another track without reporting its status", () => {
    const resolver = createAnchored();

    // The framework-updates fixture is the SECOND queue entry, marked
    // UNPLAYABLE: it must not describe the track that is playing.
    expect(
      ofType(
        resolver.handleResponse(
          response("player", URLs.player, frameworkUpdatesPlayer)
        ),
        "playability"
      )
    ).toStrictEqual([]);

    // It is still that track's fact, so switching to it reports its own status.
    const effects = resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "hb-1",
      url: URLs.heartbeat,
      requestJson: { videoId: "kXYiU_JCYtU", sequenceNumber: 1 },
    });

    expect(ofType(effects, "track")[0]?.track.videoId).toBe("kXYiU_JCYtU");
    expect(ofType(effects, "playability")[0]?.playability).toStrictEqual({
      status: "UNPLAYABLE",
      reason: "This video is not available",
    });
  });

  it("reports a later response for the current track, not the prefetch", () => {
    const resolver = createNowPlayingResolver();
    // Anchor only: no player facts, so the app-level status is unknown.
    resolver.handleResponse(response("next", URLs.next, initialNext));

    expect(
      resolver.handleResponse(
        response("player", URLs.player, frameworkUpdatesPlayer)
      )
    ).toStrictEqual([]);

    const effects = resolver.handleResponse(
      response("player", URLs.player, basicPlayer)
    );

    expect(ofType(effects, "playability")[0]?.playability).toStrictEqual({
      status: "OK",
      reason: null,
    });
  });

  it("reports playability only when the current track's status changes", () => {
    const resolver = createAnchored();
    resolver.handleResponse(
      response("player", URLs.player, frameworkUpdatesPlayer)
    );
    resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "hb-1",
      url: URLs.heartbeat,
      requestJson: { videoId: "kXYiU_JCYtU", sequenceNumber: 1 },
    });

    // Same status for the current track: nothing new to say.
    expect(
      resolver.handleResponse(
        response("player", URLs.player, frameworkUpdatesPlayer)
      )
    ).toStrictEqual([]);

    // Switching back promotes the first track's own status again.
    const effects = resolver.handleRequest({
      endpoint: "heartbeat",
      requestId: "hb-2",
      url: URLs.heartbeat,
      requestJson: { videoId: "dQw4w9WgXcQ", sequenceNumber: 2 },
    });

    expect(ofType(effects, "playability")[0]?.playability).toStrictEqual({
      status: "OK",
      reason: null,
    });
  });

  it("mirrors playback state and marks hook health", () => {
    const resolver = createNowPlayingResolver();
    const first = resolver.handleVideoEvent(play(true, 500));

    expect(ofType(first, "hook-health")).toStrictEqual([
      { type: "hook-health", hooked: true, lastEventAt: 500 },
    ]);
    expect(ofType(first, "playback")[0]?.playback).toStrictEqual({
      paused: false,
      currentTime: 0,
    });

    const progress = resolver.handleVideoEvent({
      type: "timeupdate",
      at: 900,
      currentTime: 42.5,
      duration: 213,
      paused: false,
      volume: 0.4,
    });

    expect(ofType(progress, "playback")[0]?.playback).toStrictEqual({
      paused: false,
      currentTime: 42.5,
      duration: 213,
      volume: 0.4,
    });
    expect(ofType(progress, "hook-health")[0]?.lastEventAt).toBe(900);

    const paused = resolver.handleVideoEvent({ type: "pause", at: 1000 });

    expect(ofType(paused, "playback")[0]?.playback).toStrictEqual({
      paused: true,
    });

    const ended = resolver.handleVideoEvent({ type: "ended", at: 1100 });

    expect(ofType(ended, "playback")[0]?.playback).toStrictEqual({
      paused: true,
    });
  });

  it("drops non-finite duration and currentTime values", () => {
    const resolver = createNowPlayingResolver();
    const effects = resolver.handleVideoEvent({
      type: "timeupdate",
      at: 1,
      currentTime: Number.NaN,
      duration: Number.POSITIVE_INFINITY,
    });

    expect(ofType(effects, "playback")).toStrictEqual([]);
  });
});
