/**
 * Debug overlay renderer — a plain local page, no framework.
 *
 * It reads the same `window.lounge` bridge the YouTube Music page uses and
 * renders the latest `state-snapshot`; it never talks to the network and never
 * loads remote content. Gated by `LOUNGE_DEBUG_STATE=1` in the main process, so
 * the default app never opens it.
 */

import type { Lyrics, StateSnapshot } from "@lounge/ipc";

import type { LoungeMusicApi } from "../../shared/api";

/** How many lyric lines fit in the overlay without it becoming a wall. */
const LYRICS_PREVIEW_LINES = 3;

const byId = (id: string): HTMLElement => {
  const element = document.querySelector<HTMLElement>(`#${id}`);
  if (!element) {
    throw new Error(`overlay element #${id} is missing`);
  }
  return element;
};

const fields = {
  author: byId("author"),
  hook: byId("hook"),
  lyrics: byId("lyrics"),
  playability: byId("playability"),
  playback: byId("playback"),
  position: byId("position"),
  queue: byId("queue"),
  track: byId("track"),
  updated: byId("updated"),
  volume: byId("volume"),
};

const formatTime = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

const preview = (lines: readonly string[]): string => {
  const present = lines
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (present.length === 0) {
    return "no lines";
  }
  return present.slice(0, LYRICS_PREVIEW_LINES).join("\n");
};

const lyricLines = (lyrics: Lyrics): readonly string[] => {
  switch (lyrics.kind) {
    case "static": {
      return lyrics.text.split("\n");
    }
    case "timed": {
      return lyrics.lines.map((line) => line.text);
    }
    default: {
      return [];
    }
  }
};

const describeLyrics = (lyrics: Lyrics | null): string => {
  if (lyrics === null) {
    return "none";
  }
  return `${lyrics.kind} (${lyricLines(lyrics).length} lines)\n${preview(lyricLines(lyrics))}`;
};

const describeHook = (state: StateSnapshot): string => {
  const { hooked, lastEventAt } = state.videoHookHealth;
  if (!hooked) {
    return "not hooked";
  }
  if (lastEventAt === null) {
    return "hooked · no event yet";
  }
  return `hooked · last event ${Math.max(0, Math.round((Date.now() - lastEventAt) / 1000))}s ago`;
};

const describePlayability = (state: StateSnapshot): string => {
  if (state.playability === null) {
    return "unknown";
  }
  const { reason, status } = state.playability;
  return reason === null || reason === "" ? status : `${status} — ${reason}`;
};

const render = (state: StateSnapshot): void => {
  const { playback } = state;

  fields.track.textContent =
    state.track === null ? "nothing playing" : state.track.title;
  fields.author.textContent = state.track === null ? "—" : state.track.author;
  fields.playback.textContent = playback.paused ? "paused" : "playing";
  fields.position.textContent = `${formatTime(playback.currentTime)} / ${formatTime(playback.duration)}`;
  fields.volume.textContent = `${Math.round(playback.volume * 100)}%`;
  fields.queue.textContent = `${state.queue.length} queued`;
  fields.lyrics.textContent = describeLyrics(state.lyrics);
  fields.hook.textContent = describeHook(state);
  fields.playability.textContent = describePlayability(state);
  fields.updated.textContent = new Date().toLocaleTimeString();
};

const reportFailure = (message: string): void => {
  fields.updated.textContent = message;
};

const start = (): void => {
  const api: LoungeMusicApi | undefined = window.lounge;
  if (!api) {
    reportFailure("preload bridge unavailable");
    return;
  }

  try {
    api.subscribe(
      "state-snapshot",
      (state) => {
        render(state);
      },
      (failure) => {
        reportFailure(`snapshot rejected: ${failure.code}`);
      }
    );
  } catch (error: unknown) {
    reportFailure(`subscribe failed: ${String(error)}`);
  }
};

start();
