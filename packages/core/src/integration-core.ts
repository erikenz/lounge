/**
 * Integration core — the single writer of the state store.
 *
 * Wires the CDP interceptor, the parsers, the now-playing resolver and the
 * store together. Nothing here touches the YouTube DOM: all YouTube state comes
 * from the network layer, all playback state from the video element events the
 * renderer forwards through `VideoEventSource`.
 */

import type { WebContentsLike } from "./cdp/cdp-types";
import { createNetworkInterceptor } from "./cdp/interceptor";
import type { NetworkInterceptor } from "./cdp/interceptor";
import { createNowPlayingResolver } from "./resolve/resolver";
import type { ResolverEffect, VideoEventSource } from "./resolve/resolver";
import { createLoungeStore } from "./state/store";
import type { LoungeStore } from "./state/store";

export interface IntegrationCoreOptions {
  readonly webContentsLike: WebContentsLike;
  readonly videoEvents: VideoEventSource;
}

export interface IntegrationCore {
  readonly store: LoungeStore;
  readonly interceptor: NetworkInterceptor;
  /**
   * Points the core at a fresh page, keeping the store — and therefore every
   * subscriber the app built on it (the plugin runtime, MPRIS, the volume
   * loop) — live. For a window the app has replaced.
   */
  retarget: (webContentsLike: WebContentsLike) => void;
  /** Idempotent: unsubscribes everything and detaches the debugger. */
  stop: () => void;
}

const applyEffect = (store: LoungeStore, effect: ResolverEffect): void => {
  switch (effect.type) {
    case "track": {
      // Lyrics belong to a track, so they are cleared on switch.
      store.update({ track: effect.track, lyrics: null });
      break;
    }
    case "playback": {
      store.update({
        playback: { ...store.get().playback, ...effect.playback },
      });
      break;
    }
    case "queue": {
      store.update({ queue: effect.queue });
      break;
    }
    case "lyrics": {
      store.update({ lyrics: effect.lyrics });
      break;
    }
    case "playability": {
      store.update({ playability: effect.playability });
      break;
    }
    case "hook-health": {
      store.update({
        videoHookHealth: {
          hooked: effect.hooked,
          lastEventAt: effect.lastEventAt,
        },
      });
      break;
    }
    default: {
      break;
    }
  }
};

export const createIntegrationCore = (
  options: IntegrationCoreOptions
): IntegrationCore => {
  const store = createLoungeStore();
  const resolver = createNowPlayingResolver();
  const interceptor = createNetworkInterceptor(options.webContentsLike);

  const applyEffects = (effects: readonly ResolverEffect[]): void => {
    for (const effect of effects) {
      applyEffect(store, effect);
    }
  };

  const unsubscribeRequests = interceptor.onRequest((event) => {
    applyEffects(resolver.handleRequest(event));
  });

  const unsubscribeResponses = interceptor.onResponse((event) => {
    applyEffects(resolver.handleResponse(event));
  });

  const unsubscribeVideo = options.videoEvents.subscribe((payload) => {
    applyEffects(
      resolver.handleVideoEvent({ ...payload, at: payload.at ?? Date.now() })
    );
    // Idempotent: re-attaches if a navigation detached the debugger.
    interceptor.start();
  });

  interceptor.start();

  let stopped = false;
  const stop = (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    unsubscribeVideo();
    unsubscribeRequests();
    unsubscribeResponses();
    interceptor.stop();
  };

  const retarget = (webContentsLike: WebContentsLike): void => {
    interceptor.retarget(webContentsLike);
  };

  return { retarget, store, interceptor, stop };
};
