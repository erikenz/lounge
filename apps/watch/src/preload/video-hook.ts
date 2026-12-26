/**
 * Video element hook — the ONLY place in the app that touches the DOM.
 *
 * It uses exactly one standard element (`<video>`) and exactly the standard
 * media events: no YouTube markup, no CSS selectors, no Polymer internals. Every
 * callback is wrapped so a broken page can never make the preload throw, and
 * health is reported on every attach/detach/failure transition.
 *
 * Duration is reported on the event AFTER `play` because metadata may not be
 * loaded at play time: a fresh start immediately probes `duration` and otherwise
 * arms a one-shot `durationchange` listener.
 *
 * The same hook is the write path, in two shapes:
 *
 * - `main->renderer` playback commands are applied to the hooked element's
 *   standard `volume` / `currentTime` / `playbackRate` properties and PiP method
 *   ({@link applyPlaybackCommand});
 * - `main->renderer` transport commands go to the media-session handlers the page
 *   itself registered, so next/previous work without this app touching YouTube's
 *   UI ({@link applyTransportCommand}). The wrap that records those handlers is
 *   installed here, before the page's own player code runs.
 */

import type {
  PlaybackCommand,
  TransportCommand,
  VideoEvent,
  VideoHealth,
} from "@lounge/ipc";
import type { MediaSessionActionName } from "@lounge/shell/media-session-actions";
import type { PlaybackCommandWarn } from "@lounge/shell/playback-command";
import { applyPlaybackCommand } from "@lounge/shell/playback-command";
import { applyTransportCommand } from "@lounge/shell/transport";

/** YTM is a SPA: re-poll for the element and for URL changes. */
const POLL_INTERVAL_MS = 500;
/** `timeupdate` fires ~4x/s; report it at ~1/s. */
const TIMEUPDATE_INTERVAL_MS = 1000;
/** Report "not found" once, after this many empty polls. */
const MISSES_BEFORE_FAILURE = 10;

export interface VideoHook {
  /** Detaches listeners and stops polling. Safe to call more than once. */
  readonly stop: () => void;
}

export interface VideoHookOptions {
  readonly document: Document;
  readonly emitEvent: (event: VideoEvent) => void;
  readonly emitHealth: (health: VideoHealth) => void;
  /**
   * Subscribes to `main->renderer` playback commands and returns a disposer.
   *
   * Injected rather than imported so the hook keeps its single dependency (the
   * `<video>` element) and the preload stays the only place that owns the
   * bridge API.
   */
  readonly subscribeCommands?: (
    handler: (command: PlaybackCommand) => void
  ) => () => void;
  /**
   * Asks the page's own media session for one action, when the preload installed
   * the capture in the page's world.
   *
   * Injected like `subscribeCommands` so the hook keeps its single dependency
   * (the page's standard objects) and the preload stays the only place that owns
   * the crossing into the main world. Omitted simply means "no transport".
   */
  readonly requestTransport?: (action: MediaSessionActionName) => boolean;
  /**
   * Subscribes to `main->renderer` transport commands and returns a disposer.
   *
   * Same path as `subscribeCommands`, a different channel: these are served by
   * the page's media session rather than by the element's properties.
   */
  readonly subscribeTransport?: (
    handler: (command: TransportCommand) => void
  ) => () => void;
  /** Sink for commands that cannot be applied; defaults to `console.warn`. */
  readonly warn?: PlaybackCommandWarn;
  /** Clock seam for the timeupdate throttle. */
  readonly now?: () => number;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Non-negative seconds, or `undefined` when the media value is unusable. */
const optionalSeconds = (value: number): number | undefined => {
  if (!isFiniteNumber(value) || value < 0) {
    return undefined;
  }
  return value;
};

/** `HTMLMediaElement.volume` is 0..1; anything else is dropped. */
const optionalLevel = (value: number): number | undefined => {
  if (!isFiniteNumber(value) || value < 0 || value > 1) {
    return undefined;
  }
  return value;
};

type MediaEventType =
  | "durationchange"
  | "loadedmetadata"
  | "pause"
  | "play"
  | "seeked"
  | "timeupdate"
  | "volumechange";

export const startVideoHook = (options: VideoHookOptions): VideoHook => {
  const { document } = options;
  const clock = options.now ?? Date.now;

  let attachedElement: HTMLVideoElement | null = null;
  let listenerCleanups: (() => void)[] = [];
  let probeCleanups: (() => void)[] = [];
  /** Last delivered health transition; the reason participates in the dedupe. */
  let lastHealth: { hooked: boolean; reason: string | undefined } | null = null;
  let lastTimeupdateAt = 0;
  let lastHref = "";
  let misses = 0;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let unsubscribeCommands: (() => void) | undefined;
  let unsubscribeTransport: (() => void) | undefined;

  const warn: PlaybackCommandWarn =
    options.warn ??
    ((message) => {
      console.warn("[lounge-watch]", message);
    });

  const emit = (event: VideoEvent): void => {
    try {
      options.emitEvent(event);
    } catch {
      // A rejected bridge call must never propagate into the page.
    }
  };

  const reportHealth = (hooked: boolean, reason?: string): void => {
    // Dedupe on the reason too: while still unhooked, a different reason (e.g.
    // "not found" after "removed") is a new fact main should see, not a repeat.
    const last = lastHealth;
    if (last !== null && last.hooked === hooked && last.reason === reason) {
      return;
    }
    lastHealth = { hooked, reason };
    try {
      options.emitHealth(
        reason === undefined ? { hooked } : { hooked, reason }
      );
    } catch {
      // Same contract as `emit`: never throw out of the preload.
    }
  };

  const clearProbe = (): void => {
    for (const cleanup of probeCleanups) {
      try {
        cleanup();
      } catch {
        // The element may already be gone.
      }
    }
    probeCleanups = [];
  };

  const emitLoadedMetadata = (video: HTMLVideoElement): void => {
    const duration = optionalSeconds(video.duration);
    emit(
      duration === undefined
        ? { type: "loadedmetadata" }
        : { duration, type: "loadedmetadata" }
    );
  };

  /**
   * One-shot duration catch-up for a fresh start: the element's duration is the
   * only thing the main process needs to resolve the new track.
   */
  const armDurationProbe = (video: HTMLVideoElement): void => {
    clearProbe();
    let settled = false;
    const settle = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      const duration = optionalSeconds(video.duration);
      clearProbe();
      if (duration !== undefined) {
        emit({ duration, type: "loadedmetadata" });
      }
    };
    if (optionalSeconds(video.duration) !== undefined) {
      settle();
      return;
    }
    try {
      video.addEventListener("durationchange", settle, { once: true });
      probeCleanups.push(() => {
        video.removeEventListener("durationchange", settle);
      });
    } catch {
      // Detached element: the regular poll re-hooks on the next tick.
    }
  };

  const bind = (
    video: HTMLVideoElement,
    type: MediaEventType,
    handler: EventListener
  ): void => {
    video.addEventListener(type, handler);
    listenerCleanups.push(() => {
      video.removeEventListener(type, handler);
    });
  };

  const attach = (video: HTMLVideoElement): void => {
    attachedElement = video;
    misses = 0;
    // The new element's first timeupdate must not be swallowed by the previous
    // element's throttle window.
    lastTimeupdateAt = 0;

    const emitPlaying = (): void => {
      const currentTime = optionalSeconds(video.currentTime) ?? 0;
      emit({ currentTime, type: "play" });
      if (currentTime < 1) {
        emit({ type: "freshStart" });
        armDurationProbe(video);
      }
    };

    bind(video, "play", emitPlaying);

    bind(video, "pause", () => {
      emit({
        currentTime: optionalSeconds(video.currentTime) ?? 0,
        type: "pause",
      });
    });

    bind(video, "timeupdate", () => {
      const at = clock();
      if (at - lastTimeupdateAt < TIMEUPDATE_INTERVAL_MS) {
        return;
      }
      lastTimeupdateAt = at;
      const currentTime = optionalSeconds(video.currentTime);
      if (currentTime === undefined) {
        return;
      }
      const duration = optionalSeconds(video.duration);
      emit(
        duration === undefined
          ? { currentTime, type: "timeupdate" }
          : { currentTime, duration, type: "timeupdate" }
      );
    });

    bind(video, "volumechange", () => {
      const volume = optionalLevel(video.volume);
      emit(
        volume === undefined
          ? { type: "volumechange" }
          : { type: "volumechange", volume }
      );
    });

    bind(video, "seeked", () => {
      const currentTime = optionalSeconds(video.currentTime);
      if (currentTime !== undefined) {
        emit({ currentTime, type: "seeked" });
      }
    });

    bind(video, "loadedmetadata", () => {
      emitLoadedMetadata(video);
    });

    reportHealth(true);
    // A full page load or a replaced element can already be playing when the
    // hook attaches, so the `play` event happened before there was a listener.
    // Report the current state once so the main store does not stay paused.
    if (!video.paused) {
      emitPlaying();
    }
  };

  const detach = (reason: string): void => {
    for (const cleanup of listenerCleanups) {
      try {
        cleanup();
      } catch {
        // The element may already be gone.
      }
    }
    listenerCleanups = [];
    clearProbe();
    attachedElement = null;
    reportHealth(false, reason);
  };

  const findVideo = (): HTMLVideoElement | null =>
    document.querySelector("video");

  /** SPA navigation replaces the element; re-hook from scratch when the URL moves. */
  const checkNavigation = (): void => {
    const { href } = document.location;
    if (href === lastHref) {
      return;
    }
    lastHref = href;
    if (attachedElement) {
      detach("navigation");
    }
  };

  const poll = (): void => {
    if (stopped) {
      return;
    }
    try {
      const video = findVideo();
      if (!video) {
        if (attachedElement) {
          detach("video element removed");
          return;
        }
        misses += 1;
        if (misses === MISSES_BEFORE_FAILURE) {
          reportHealth(false, "video element not found");
        }
        return;
      }
      // Known quirk, pinned in the tests: while the old element is still what
      // querySelector returns (detached but not yet replaced), this detaches as
      // "replaced" and immediately re-hooks that same disconnected node. It is
      // harmless — every listener is cleaned up in `detach`, and the next poll
      // re-hooks the live element — so the poll does not fight it.
      if (video !== attachedElement || !video.isConnected) {
        if (attachedElement) {
          detach("video element replaced");
        }
        attach(video);
      }
    } catch {
      reportHealth(false, "hook error");
    }
  };

  lastHref = document.location.href;
  poll();
  timer = setInterval(() => {
    checkNavigation();
    poll();
  }, POLL_INTERVAL_MS);

  /**
   * Commands apply to whatever element is hooked right now: the subscription
   * outlives SPA navigation, so it must never hold on to a detached element.
   */
  const applyCommand = (command: PlaybackCommand): void => {
    const video = attachedElement;
    if (video === null) {
      warn(`no video element hooked; dropped "${command.type}" command`);
      return;
    }
    try {
      applyPlaybackCommand(video, command, warn);
    } catch {
      warn(`could not apply "${command.type}" command`);
    }
  };

  /**
   * Whether the page can serve a transport action, asked per command.
   *
   * Best-effort by construction: a handler the page registered before the capture
   * existed cannot be read back, so the answer is whatever the page has recorded
   * right now.
   */
  const requestTransport = options.requestTransport ?? null;

  if (options.subscribeCommands) {
    try {
      unsubscribeCommands = options.subscribeCommands(applyCommand);
    } catch {
      // A missing bridge must not break the page.
    }
  }

  if (options.subscribeTransport) {
    try {
      unsubscribeTransport = options.subscribeTransport((command) => {
        try {
          applyTransportCommand(
            command,
            { page: requestTransport, video: attachedElement },
            warn
          );
        } catch {
          warn(`could not apply "${command.action}" transport command`);
        }
      });
    } catch {
      // Same contract as the playback subscription: a missing bridge is not a
      // reason to break the page.
    }
  }

  return {
    stop: () => {
      if (stopped) {
        return;
      }
      stopped = true;
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
      for (const unsubscribe of [unsubscribeCommands, unsubscribeTransport]) {
        try {
          unsubscribe?.();
        } catch {
          // Same contract as every other exit path: never throw out of the hook.
        }
      }
      unsubscribeCommands = undefined;
      unsubscribeTransport = undefined;
      detach("stopped");
    },
  };
};
