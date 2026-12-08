/**
 * Volume restore: apply the level the user left behind.
 *
 * `config.volume` is persisted on every `volumechange`, but nothing ever wrote it
 * back into the store, so after a restart YouTube's own restore decided the level
 * and the store — and every panel, the debug window and MPRIS with it — showed
 * YouTube's value instead of the app's. This module closes that loop. It belongs
 * to the app wiring, not a plugin: it is about the app's own persisted
 * preference, it has no settings and no UI.
 *
 * The shape mirrors {@link attachVolumeForwarder} on purpose: one store
 * subscription, "a track start" is a `videoId` change, and the write goes through
 * the store's documented writer path (`stateStore.update`), so the existing
 * forwarder sends the level to the page's `<video>` element. Nothing here talks
 * to the page directly.
 *
 * ## Why the stored value is handed in, not read here
 *
 * The page's own restore is a `volumechange`, and `index.ts` persists *every*
 * `volumechange` into `config.volume`. Reading the config at track-start time
 * would therefore often read back YouTube's freshly restored level — the exact
 * value this feature exists to override. The app therefore snapshots
 * `configStore.get("volume")` once, before the music window exists, and passes
 * that number in.
 *
 * ## The re-assert
 *
 * YouTube restores its volume during player initialisation, so that event can
 * land *after* our write on the same track start. Same lesson as
 * `channel-defaults`: write immediately, then keep one pending restore armed for
 * that `videoId` for a bounded number of writes. Each later volume change on that
 * same track either differs from the wanted level — a late restore, re-asserted
 * once — or already matches (the echo of our own write) and costs nothing. Once
 * the budget ({@link MAX_REASSERTS}) is spent the marker is dropped and every
 * later change, a manual one included, stands.
 *
 * ## Interplay with `channel-defaults`
 *
 * That plugin also writes the volume on a track start, with its own single
 * re-assert, and its per-channel default is the more specific intent. Two rules
 * keep it that way, so that the LAST writer of a track start wins and that writer
 * is the channel default: this module attaches before any plugin is enabled
 * (subscription order), and the pending restore is armed one microtask *after*
 * the track-start notification, i.e. after every synchronous writer of that same
 * notification has landed. If the level it finds when arming is no longer ours,
 * something with a stronger claim already chose one and the restore yields
 * instead of fighting it. Without `channel-defaults` — or for a channel with no
 * default — the write stands and a late YouTube restore is re-asserted.
 */
import type { LoungeState, LoungeStore } from "@lounge/core";

/** A smaller difference is the echo of what was just forwarded. */
export const VOLUME_EPSILON = 0.001;
/**
 * Writes one track start may cost after the immediate one.
 *
 * Two is the empirical cap: YouTube restores once, and a second overwrite is
 * already a user (or a plugin) deliberately moving the level.
 */
export const MAX_REASSERTS = 2;

/** What the restorer looks at: one track identity and the live level. */
export interface VolumeRestoreInput {
  readonly videoId: string | null;
  readonly volume: number;
}

/** The three things the restorer needs from its host. */
export interface VolumeRestorePorts {
  /** `config.volume` as it was before the page could overwrite it. */
  readonly storedVolume: number | undefined;
  /** The level the store holds right now. */
  readonly readVolume: () => number;
  /** Writes one level through the store's writer path. */
  readonly writeVolume: (level: number) => void;
}

export interface VolumeRestorer {
  /** Feeds one store snapshot; the whole of the logic lives behind it. */
  readonly observe: (input: VolumeRestoreInput) => void;
}

/** One armed restore: the wanted level and the track start it belongs to. */
interface PendingRestore {
  readonly level: number;
  readonly videoId: string;
  reassertsLeft: number;
}

const clampLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

/**
 * The restore logic, with no store attached.
 *
 * Pure in the sense that matters here: every read and write goes through
 * {@link VolumeRestorePorts}, so a test drives it with a plain fake and the
 * wiring below stays a two-line adapter.
 */
export const createVolumeRestorer = (
  ports: VolumeRestorePorts
): VolumeRestorer => {
  const { storedVolume } = ports;
  const target =
    storedVolume === undefined ? undefined : clampLevel(storedVolume);
  let lastVideoId: string | null = null;
  let lastVolume = Number.NaN;
  let pending: PendingRestore | null = null;

  /**
   * Arms the re-assert one microtask later.
   *
   * The delay is the whole interplay rule (see the file header): a writer that
   * reacted to the same track start — `channel-defaults`, in practice — has
   * landed by then, and a level that is no longer ours means it won and we stay
   * out of its way.
   */
  const arm = (videoId: string): void => {
    queueMicrotask(() => {
      if (target === undefined || pending !== null) {
        return;
      }
      // The track moved on, so a newer track start owns the level now.
      if (lastVideoId !== videoId) {
        return;
      }
      if (Math.abs(ports.readVolume() - target) > VOLUME_EPSILON) {
        return;
      }
      pending = { level: target, reassertsLeft: MAX_REASSERTS, videoId };
    });
  };

  const startTrack = (videoId: string, volume: number): void => {
    // A new track replaces whatever the previous one had armed.
    pending = null;
    if (target === undefined) {
      return;
    }
    if (Math.abs(clampLevel(volume) - target) > VOLUME_EPSILON) {
      ports.writeVolume(target);
    }
    arm(videoId);
  };

  const reassert = (videoId: string | null, volume: number): void => {
    const armed = pending;
    if (armed === null || !Object.is(videoId, armed.videoId)) {
      return;
    }
    // The echo of our own write: nothing to re-assert, and the marker stays
    // armed for the restore that may still land.
    if (Math.abs(clampLevel(volume) - armed.level) <= VOLUME_EPSILON) {
      return;
    }
    armed.reassertsLeft -= 1;
    if (armed.reassertsLeft <= 0) {
      // Spent before the write: this write's own echo must not re-enter armed.
      pending = null;
    }
    ports.writeVolume(armed.level);
  };

  return {
    observe: ({ videoId, volume }) => {
      const volumeChanged = !Object.is(volume, lastVolume);
      lastVolume = volume;
      const started = videoId !== null && !Object.is(videoId, lastVideoId);
      lastVideoId = videoId;
      // Volume first: a patch carrying both belongs to the outgoing track.
      if (volumeChanged) {
        reassert(videoId, volume);
      }
      if (started) {
        startTrack(videoId, volume);
      }
    },
  };
};

const readInput = (state: LoungeState): VolumeRestoreInput => ({
  videoId: state.track?.videoId ?? null,
  volume: state.playback.volume,
});

export interface VolumeRestoreOptions {
  /** `core.store`, the same store the volume forwarder watches. */
  readonly stateStore: LoungeStore;
  /** `config.volume` read before the music window could change it. */
  readonly storedVolume: number | undefined;
}

/**
 * Attaches the restore to the live store; returns its unsubscribe.
 *
 * The current snapshot counts as one track start: the runtime is built after the
 * music window has loaded, so by then a track can already be playing.
 *
 * Attach this AFTER {@link attachVolumeForwarder}: the forwarder seeds its
 * "already sent" level from the store, so a write made before it exists would
 * never reach the page.
 */
export const attachVolumeRestore = (
  options: VolumeRestoreOptions
): (() => void) => {
  const { stateStore } = options;
  const restorer = createVolumeRestorer({
    readVolume: () => stateStore.get().playback.volume,
    storedVolume: options.storedVolume,
    writeVolume: (level) => {
      const { playback } = stateStore.get();
      stateStore.update({ playback: { ...playback, volume: level } });
    },
  });

  restorer.observe(readInput(stateStore.get()));

  return stateStore.subscribe((state) => {
    restorer.observe(readInput(state));
  });
};
