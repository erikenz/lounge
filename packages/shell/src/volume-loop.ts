/**
 * The volume loop: every app-side thing the volume level does, in one module.
 *
 * Before this module, "volume" was scattered across `index.ts` (persistence on
 * every `volumechange`), `plugins.ts` (`attachVolumeForwarder`), and
 * `volume-restore.ts` (track-start restore) — with the 0.001 echo band declared
 * three times and correctness resting on the subscription order of two
 * subscribers and one microtask. One store subscription now drives all of it,
 * so attach order cannot matter and the interplay rules live in exactly one
 * place.
 *
 * ## The loop, one store snapshot at a time
 *
 * 1. **Forward.** A level that differs from the last forwarded one by more than
 *    {@link VOLUME_EPSILON} is a fresh write — a plugin (`ctx.set` → store), a
 *    keyboard step, or the user's slider. It goes to the page's `<video>`
 *    element and into `config.volume`. A level within the epsilon is the echo of
 *    our own command returning through the page: the loop ends there.
 * 2. **Adopt.** A fresh write is also the user's newest intent, so it becomes
 *    the restore target — unless the write happened inside a contested track
 *    start (step 4), where a more specific writer may own the level, or no
 *    track is playing, where YouTube's own player-init restore must not be
 *    mistaken for a preference. A user-set level therefore survives track
 *    changes instead of being clobbered by a stale snapshot.
 * 3. **Re-assert.** While a pending restore is armed (step 4), a fresh write
 *    that differs from the wanted level is written back — bounded by
 *    {@link MAX_REASSERTS} and by {@link REASSERT_WINDOW_MS}. YouTube restores
 *    its volume during player initialisation, seconds into a track start; a
 *    change after that window is a person, not the player, and it stands.
 * 4. **Track start.** A `videoId` change restores the wanted level and arms the
 *    pending restore one microtask later — after every synchronous writer of
 *    that same notification has landed. If the level it finds is no longer
 *    ours, a stronger claim (`channel-defaults`' per-channel default) already
 *    chose one and the restore yields instead of fighting it.
 *
 * ## Why persistence lives here
 *
 * `config.volume` used to be written from the hook's `volumechange` event in
 * `index.ts`. The store already receives exactly those levels — the core maps
 * `volumechange` into a playback patch — so the loop persists at the same point
 * in the data path without a second subscriber, and no throttle is needed: the
 * hook reports volume at most a few times a second, and a trailing-edge
 * throttle would only add a way to lose the last write at shutdown.
 *
 * ## One epsilon, mostly
 *
 * {@link VOLUME_EPSILON} is the one echo band for this whole module. Plugin
 * packages keep their own copy in `@lounge/plugin-kit` because a plugin cannot
 * import an app module — that copy governs plugin-side reads, this one governs
 * the app-side loop, and they agree on 0.001.
 *
 * The write path itself is untouched: plugins still write through `ctx.set` →
 * store → this module's forward.
 */
import type { LoungeState, LoungeStore } from "@lounge/core";

export const VOLUME_EPSILON = 0.001;
/**
 * How long a forwarded level may echo back and still be recognised.
 *
 * Two fresh writes can cross (for example a plugin's write and the page's own
 * report): the page echoes both, and the echo of the earlier one arrives after
 * the later one was forwarded. Remembering forwarded levels for a short while
 * keeps such an echo from being mistaken for a new write and bounced back — the
 * ping-pong that made the volume oscillate faster and faster.
 */
export const ECHO_WINDOW_MS = 1000;
/**
 * Writes one track start may cost after the immediate one.
 *
 * Two is the empirical cap: YouTube restores once, and a second overwrite is
 * already a user (or a plugin) deliberately moving the level.
 */
export const MAX_REASSERTS = 2;
/**
 * How long a track start may keep re-asserting its restored level.
 *
 * YouTube's own restore lands during player initialisation, within the first
 * seconds of a track. Beyond that, a differing volume is a person acting, and
 * re-asserting would clobber it — the bug this window exists to prevent.
 */
export const REASSERT_WINDOW_MS = 5000;

/** What the loop looks at: one track identity and the live level. */
export interface VolumeObservation {
  readonly videoId: string | null;
  readonly volume: number;
}

export interface VolumeLoopPorts {
  /** The core's store, the same one plugins write through. */
  readonly stateStore: LoungeStore;
  /**
   * `config.volume` read before the music window could overwrite it.
   *
   * Seeds the restore target; every later fresh write keeps it current. A first
   * launch with nothing stored restores nothing, like before.
   */
  readonly storedVolume: number | undefined;
  /** Delivers one level to the page's `<video>` element. */
  readonly sendToPage: (level: number) => void;
  /** Persists one level into `config.volume`. */
  readonly persist: (level: number) => void;
  /** Clock seam for the re-assert window. */
  readonly now?: () => number;
}

export interface VolumeLoop {
  /** Feeds one store snapshot; the whole of the logic lives behind it. */
  readonly observe: (observation: VolumeObservation) => void;
}

/** One armed restore: the wanted level, the track start it belongs to, and its deadline. */
interface PendingRestore {
  readonly level: number;
  readonly until: number;
  readonly videoId: string;
  reassertsLeft: number;
}

/** One level recently sent to the page, kept until its echo has been seen. */
interface ForwardedLevel {
  readonly level: number;
  readonly at: number;
}

const clampLevel = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
};

/**
 * The loop's logic, attached to whatever store the ports name.
 *
 * The store is the test seam: a real `createLoungeStore` costs nothing, and a
 * test drives the whole loop with recorded ports and `store.update`.
 */
export const createVolumeLoop = (ports: VolumeLoopPorts): VolumeLoop => {
  const clock = ports.now ?? Date.now;
  const { stateStore } = ports;

  let target =
    ports.storedVolume === undefined
      ? undefined
      : clampLevel(ports.storedVolume);
  let lastForwarded = clampLevel(stateStore.get().playback.volume);
  const recentForwards: ForwardedLevel[] = [];
  /** Non-null while this loop itself is writing the store (restore/re-assert). */
  let internalWrite: number | null = null;
  let pending: PendingRestore | null = null;
  /** True from a track start until the microtask has decided who owns the level. */
  let contested = false;
  let lastVideoId: string | null = null;

  const readVolume = (): number => clampLevel(stateStore.get().playback.volume);

  /**
   * Writes one level through the store's documented writer path. This is also
   * how a restore reaches the page: the write re-enters `observe`, step 1
   * forwards it, and the page's echo of it is suppressed by the epsilon.
   */
  const writeVolume = (level: number): void => {
    const { playback } = stateStore.get();
    internalWrite = level;
    try {
      stateStore.update({ playback: { ...playback, volume: level } });
    } finally {
      internalWrite = null;
    }
  };

  const pruneForwards = (now: number): void => {
    // Entries are appended in clock order.
    while (
      recentForwards.length > 0 &&
      now - recentForwards[0].at > ECHO_WINDOW_MS
    ) {
      recentForwards.shift();
    }
  };

  const takeForward = (level: number): boolean => {
    const index = recentForwards.findIndex(
      (entry) => Math.abs(entry.level - level) < VOLUME_EPSILON
    );
    if (index === -1) {
      return false;
    }
    recentForwards.splice(index, 1);
    return true;
  };

  const rememberForward = (level: number, at: number): void => {
    for (let index = recentForwards.length - 1; index >= 0; index -= 1) {
      if (
        Math.abs((recentForwards[index]?.level ?? -1) - level) < VOLUME_EPSILON
      ) {
        recentForwards.splice(index, 1);
      }
    }
    recentForwards.push({ at, level });
  };

  const arm = (videoId: string): void => {
    queueMicrotask(() => {
      // The contested window is over either way: whoever wrote in it won.
      contested = false;
      if (target === undefined || pending !== null) {
        return;
      }
      // The track moved on, so a newer track start owns the level now.
      if (lastVideoId !== videoId) {
        return;
      }
      if (Math.abs(readVolume() - target) > VOLUME_EPSILON) {
        return;
      }
      pending = {
        level: target,
        reassertsLeft: MAX_REASSERTS,
        until: clock() + REASSERT_WINDOW_MS,
        videoId,
      };
    });
  };

  const reassert = (videoId: string | null, volume: number): void => {
    const armed = pending;
    if (
      armed === null ||
      clock() > armed.until ||
      !Object.is(videoId, armed.videoId)
    ) {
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
    writeVolume(armed.level);
  };

  const startTrack = (videoId: string, volume: number): void => {
    // A new track replaces whatever the previous one had armed.
    pending = null;
    if (target === undefined) {
      return;
    }
    if (Math.abs(clampLevel(volume) - target) > VOLUME_EPSILON) {
      writeVolume(target);
    }
    contested = true;
    arm(videoId);
  };

  return {
    observe: ({ videoId, volume }) => {
      const level = clampLevel(volume);
      const now = clock();
      // A pending restore whose window closed is spent, whatever its budget:
      // from here on, a differing volume on this track is a person acting.
      if (pending !== null && now > pending.until) {
        pending = null;
      }
      pruneForwards(now);

      // 1 + 2. Forward fresh writes; adopt them as the user's newest intent
      // unless a contested track start may still own the level.
      const internal =
        internalWrite !== null &&
        Math.abs(level - internalWrite) < VOLUME_EPSILON;
      const matchesLast = Math.abs(level - lastForwarded) < VOLUME_EPSILON;
      let fresh = false;
      if (internal) {
        // Our own restore/re-assert write is always a fresh forward.
        takeForward(level);
        fresh = !matchesLast;
      } else if (matchesLast) {
        // The echo of the latest forward (or no change at all).
        takeForward(level);
      } else if (takeForward(level)) {
        // A late echo of an earlier forward: recognised, never bounced back.
      } else {
        fresh = true;
      }

      if (fresh) {
        lastForwarded = level;
        rememberForward(level, now);
        ports.sendToPage(level);
        ports.persist(level);
        if (
          target !== undefined &&
          !contested &&
          pending === null &&
          videoId !== null
        ) {
          target = level;
        }
      }

      // 3. Fight a late YouTube restore inside its window.
      reassert(videoId, level);

      // 4. Restore on a track start; the armed window is decided one microtask
      // later, after every synchronous writer of this notification has landed.
      const started = videoId !== null && !Object.is(videoId, lastVideoId);
      lastVideoId = videoId;
      if (started) {
        startTrack(videoId, level);
      }
    },
  };
};

const readObservation = (state: LoungeState): VolumeObservation => ({
  videoId: state.track?.videoId ?? null,
  volume: state.playback.volume,
});

/**
 * Attaches the loop to the live store; returns its unsubscribe.
 *
 * The current snapshot counts as one track start: the runtime is built after
 * the music window has loaded, so by then a track can already be playing.
 */
export const attachVolumeLoop = (ports: VolumeLoopPorts): (() => void) => {
  const loop = createVolumeLoop(ports);
  loop.observe(readObservation(ports.stateStore.get()));
  return ports.stateStore.subscribe((state) => {
    loop.observe(readObservation(state));
  });
};
