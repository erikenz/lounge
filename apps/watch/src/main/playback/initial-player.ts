/**
 * Reads the watch page's embedded initial `/player` response.
 *
 * On a direct watch-page load YouTube ships the first player payload in the
 * HTML as `ytInitialPlayerResponse` instead of issuing a `/player` request, so
 * the CDP interceptor sees no player traffic to learn the track from. The main
 * process reads only the two fields the player parser needs, checks the page
 * URL before and after the read, and lets the core's resolver switch tracks.
 */
import type { IntegrationCore } from "@lounge/core";
import { toJsonValue } from "@lounge/store";

/** Keeps a malformed or unexpectedly huge payload out of the main process. */
const MAX_INITIAL_PLAYER_JSON_LENGTH = 2_000_000;

/** Runs in the page's main world; returns a JSON string or `null`. */
export const READ_INITIAL_PLAYER_SCRIPT = `(() => {
  try {
    const response = globalThis.ytInitialPlayerResponse;
    if (response === null || typeof response !== "object") return null;
    if (response.videoDetails === null || typeof response.videoDetails !== "object") return null;
    return JSON.stringify({
      videoDetails: response.videoDetails,
      playabilityStatus: response.playabilityStatus,
    });
  } catch {
    return null;
  }
})()`;

/** Extracts the video id a watch/shorts URL points at, if any. */
export const videoIdFromWatchUrl = (url: string): string | undefined => {
  try {
    const parsed = new URL(url);
    if (parsed.origin !== "https://www.youtube.com") {
      return undefined;
    }
    if (parsed.pathname === "/watch") {
      const videoId = parsed.searchParams.get("v");
      return videoId !== null && /^[\w-]{6,}$/u.test(videoId)
        ? videoId
        : undefined;
    }
    const match = /^\/shorts\/(?<id>[\w-]{6,})/u.exec(parsed.pathname);
    return match?.groups?.id;
  } catch {
    return undefined;
  }
};

export interface InitialPlayerTarget {
  readonly executeJavaScript: (script: string) => Promise<unknown>;
  readonly getURL: () => string;
  readonly isDestroyed: () => boolean;
}

export interface InitialPlayerCore {
  readonly ingestInitialPlayer: (
    responseJson: Parameters<IntegrationCore["ingestInitialPlayer"]>[0],
    expectedVideoId?: string
  ) => void;
}

export const ingestInitialPlayer = async (
  target: InitialPlayerTarget,
  core: InitialPlayerCore
): Promise<void> => {
  if (target.isDestroyed()) {
    return;
  }
  const expectedVideoId = videoIdFromWatchUrl(target.getURL());
  if (expectedVideoId === undefined) {
    return;
  }
  try {
    const raw: unknown = await target.executeJavaScript(
      READ_INITIAL_PLAYER_SCRIPT
    );
    if (
      typeof raw !== "string" ||
      raw.length === 0 ||
      raw.length > MAX_INITIAL_PLAYER_JSON_LENGTH
    ) {
      return;
    }
    if (target.isDestroyed()) {
      return;
    }
    // The page can navigate while executeJavaScript is in flight; only ingest
    // when the URL still names the same video.
    if (videoIdFromWatchUrl(target.getURL()) !== expectedVideoId) {
      return;
    }
    const parsed: unknown = JSON.parse(raw);
    const responseJson = toJsonValue(parsed);
    if (responseJson === undefined) {
      return;
    }
    core.ingestInitialPlayer(responseJson, expectedVideoId);
  } catch (error: unknown) {
    console.warn(
      "[lounge-watch] could not read the initial player response",
      error
    );
  }
};
