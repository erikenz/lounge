/**
 * Fan-out seam between the IPC bridge and the integration core.
 *
 * The core needs a `VideoEventSource` at construction time, while the bridge
 * handlers that actually publish events only exist afterwards. This tiny bus
 * closes that loop without either package learning about the other.
 */

import type { VideoEventPayload, VideoEventSource } from "@lounge/core";

export interface VideoEventBus {
  readonly source: VideoEventSource;
  /** Called from the main-process bridge handler (payload already validated). */
  readonly publish: (payload: VideoEventPayload) => void;
}

export const createVideoEventBus = (): VideoEventBus => {
  const handlers = new Set<(payload: VideoEventPayload) => void>();

  return {
    publish: (payload) => {
      for (const handler of new Set(handlers)) {
        handler(payload);
      }
    },
    source: {
      subscribe: (handler) => {
        handlers.add(handler);
        return () => {
          handlers.delete(handler);
        };
      },
    },
  };
};
