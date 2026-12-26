/**
 * Integration core — the single writer of the state store.
 *
 * Wires the CDP interceptor, the parsers, the now-playing resolver and the
 * store together. Nothing here touches the YouTube DOM: all YouTube state comes
 * from the network layer, all playback state from the video element events the
 * renderer forwards through `VideoEventSource`.
 */

import type { WebContentsLike } from "./cdp/cdp-types";
import {
  createDormantNetworkInterceptor,
  createNetworkInterceptor,
} from "./cdp/interceptor";
import type { NetworkInterceptor } from "./cdp/interceptor";
import type { JsonValue } from "./json";
import { createNowPlayingResolver } from "./resolve/resolver";
import type { ResolverEffect, VideoEventSource } from "./resolve/resolver";
import { createLoungeStore } from "./state/store";
import type { LoungeStore } from "./state/store";
import type { LoungeState } from "./types";

export interface IntegrationCoreOptions {
  readonly webContentsLike: WebContentsLike;
  readonly videoEvents: VideoEventSource;
  /**
   * Whether the CDP interceptor attaches to the page target. Default: true.
   *
   * `false` is the documented hand-over for a session whose target an external
   * CDP client already owns: the core stays off the wire, the store, the
   * resolver and the video events stay fully live, and only wire-level
   * playback state idles. The app no longer derives this from "the port is
   * open" — a plain dev session exposes the port to nobody and must keep its
   * wire (without InnerTube traffic the store never learns the track, which
   * silently killed synced lyrics in every dev build) — so `false` is only
   * meaningful to hosts that know an external client took the target.
   */
  readonly intercept?: boolean;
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
  /**
   * Absorbs the watch page's embedded initial `/player` payload, which YouTube
   * ships in the document instead of fetching over the network. The optional
   * expected id comes from the page URL and prevents a stale read from
   * switching the store after navigation.
   */
  ingestInitialPlayer: (
    responseJson: JsonValue,
    expectedVideoId?: string
  ) => void;
  /** Idempotent: unsubscribes everything and detaches the debugger. */
  stop: () => void;
}

/**
 * A mutable `Partial<LoungeState>`: the fold assigns into it, the commit hands
 * it to the store's writer seam.
 */
type LoungeStatePatch = {
  -readonly [K in keyof LoungeState]?: LoungeState[K];
};

/**
 * Folds one resolver effect into the patch the invocation will commit.
 *
 * A `playback` patch merges over what the invocation has already folded (`patch
 * .playback`) before falling back to the committed state, so two playback
 * effects in one batch compose exactly the way two `store.update` calls used
 * to; any other slice is last-effect-wins, which is what separate updates gave.
 */
const foldEffect = (
  patch: LoungeStatePatch,
  store: LoungeStore,
  effect: ResolverEffect
): void => {
  switch (effect.type) {
    case "track": {
      // Lyrics belong to a track, so they are cleared on switch.
      patch.track = effect.track;
      patch.lyrics = null;
      break;
    }
    case "playback": {
      patch.playback = {
        ...(patch.playback ?? store.get().playback),
        ...effect.playback,
      };
      break;
    }
    case "queue": {
      patch.queue = effect.queue;
      break;
    }
    case "lyrics": {
      patch.lyrics = effect.lyrics;
      break;
    }
    case "playability": {
      patch.playability = effect.playability;
      break;
    }
    case "hook-health": {
      patch.videoHookHealth = {
        hooked: effect.hooked,
        lastEventAt: effect.lastEventAt,
      };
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
  const interceptor =
    options.intercept === false
      ? createDormantNetworkInterceptor()
      : createNetworkInterceptor(options.webContentsLike);

  const applyEffects = (effects: readonly ResolverEffect[]): void => {
    // One resolver invocation is one store write: every effect folds into a
    // single patch, so a `timeupdate` lands its `videoHookHealth` and `playback`
    // slices in one notification instead of two. The store itself no-ops (and
    // stays silent) when the folded patch changes nothing.
    const patch: LoungeStatePatch = {};
    for (const effect of effects) {
      foldEffect(patch, store, effect);
    }
    if (Object.keys(patch).length > 0) {
      store.update(patch);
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

  const ingestInitialPlayer = (
    responseJson: JsonValue,
    expectedVideoId?: string
  ): void => {
    applyEffects(
      resolver.handleInitialPlayerResponse(responseJson, expectedVideoId)
    );
  };

  return { ingestInitialPlayer, retarget, store, interceptor, stop };
};
