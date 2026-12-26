import { describe, expect, it, vi } from "vitest";

import {
  ingestInitialPlayer,
  READ_INITIAL_PLAYER_SCRIPT,
  videoIdFromWatchUrl,
} from "./initial-player";

const basicPlayer = {
  playabilityStatus: { status: "OK" },
  playerResponse: {
    videoDetails: {
      author: "Example Artist 1",
      lengthSeconds: "213",
      thumbnail: {
        thumbnails: [
          { height: 90, url: "https://example.com/thumb.jpg", width: 120 },
        ],
      },
      title: "Sample Song 1",
      videoId: "dQw4w9WgXcQ",
    },
  },
};

const responseJson = JSON.stringify({
  playabilityStatus: basicPlayer.playabilityStatus,
  videoDetails: basicPlayer.playerResponse.videoDetails,
});

const createTarget = (options: {
  readonly scriptResult?: unknown;
  readonly url?: string;
  readonly urlAfterRead?: string;
}) => {
  let url = options.url ?? "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const executeJavaScript = vi.fn<(_script: string) => Promise<unknown>>(
    (_script: string): Promise<unknown> => {
      if (options.urlAfterRead !== undefined) {
        url = options.urlAfterRead;
      }
      return Promise.resolve(options.scriptResult ?? null);
    }
  );
  return {
    executeJavaScript,
    getURL: () => url,
    isDestroyed: () => false,
  };
};

describe(videoIdFromWatchUrl, () => {
  it("reads watch and shorts URLs and rejects other pages", () => {
    expect(
      videoIdFromWatchUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
    ).toBe("dQw4w9WgXcQ");
    expect(
      videoIdFromWatchUrl("https://www.youtube.com/shorts/jNQXAC9IVRw?x=1")
    ).toBe("jNQXAC9IVRw");
    expect(
      videoIdFromWatchUrl("https://www.youtube.com/feed/subscriptions")
    ).toBeUndefined();
    expect(
      videoIdFromWatchUrl("https://music.youtube.com/watch?v=dQw4w9WgXcQ")
    ).toBeUndefined();
    expect(videoIdFromWatchUrl("not a url")).toBeUndefined();
  });
});

describe(ingestInitialPlayer, () => {
  it("reads the embedded player response and forwards it with the page video id", async () => {
    const target = createTarget({ scriptResult: responseJson });
    const ingest = vi.fn<(payload: unknown, expected?: string) => void>();
    await ingestInitialPlayer(target, { ingestInitialPlayer: ingest });

    expect(target.executeJavaScript).toHaveBeenCalledWith(
      READ_INITIAL_PLAYER_SCRIPT
    );
    expect(ingest).toHaveBeenCalledExactlyOnceWith(
      {
        playabilityStatus: basicPlayer.playabilityStatus,
        videoDetails: basicPlayer.playerResponse.videoDetails,
      },
      "dQw4w9WgXcQ"
    );
  });

  it("does nothing off a watch page or when the read returns nothing", async () => {
    const ingest = vi.fn<(payload: unknown, expected?: string) => void>();
    const home = createTarget({
      scriptResult: responseJson,
      url: "https://www.youtube.com/",
    });
    await ingestInitialPlayer(home, { ingestInitialPlayer: ingest });

    expect(home.executeJavaScript).not.toHaveBeenCalled();

    const empty = createTarget({ scriptResult: null });
    await ingestInitialPlayer(empty, { ingestInitialPlayer: ingest });

    expect(ingest).not.toHaveBeenCalled();
  });

  it("drops a response if the page navigated while the read was in flight", async () => {
    const ingest = vi.fn<(payload: unknown, expected?: string) => void>();
    const target = createTarget({
      scriptResult: responseJson,
      urlAfterRead: "https://www.youtube.com/watch?v=kXYiU_JCYtU",
    });
    await ingestInitialPlayer(target, { ingestInitialPlayer: ingest });

    expect(ingest).not.toHaveBeenCalled();
  });
});
