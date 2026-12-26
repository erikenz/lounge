/**
 * MPRIS: the freedesktop media-controller interface, so desktop shells, media
 * keys and `playerctl` can see and drive what the page is playing.
 *
 * Electron offers nothing here, so the interfaces go onto the session bus with
 * `dbus-next` directly. `mpris-service` was the obvious helper and is not used:
 * its last release is 2.1.2 (2021), it ships no types, it pins a second
 * `dbus-next` major and it hard-codes the loop/shuffle capabilities this app
 * cannot honour. Raw interfaces are the same bus surface with none of that.
 *
 * Division of labour: `mpris-mapping.ts` owns every value (snapshot -> MPRIS
 * properties, units, capability rules) and is unit-tested, `mpris-root.ts` and
 * `mpris-player.ts` are the two interfaces, and this module is only the bus
 * plumbing: export, own the name, mirror the store onto `PropertiesChanged`,
 * and disconnect on quit.
 *
 * Never fatal. A missing or unreachable session bus (headless, CI, a stripped
 * container) logs a warning and leaves the app running without a media
 * controller.
 */

import type { LoungeStore } from "@lounge/core";
import type { PlaybackCommand, TransportAction } from "@lounge/ipc";
import type {
  MprisMetadata,
  MprisProperties,
} from "@lounge/shell/mpris-mapping";
import { clampLevel, toMprisProperties } from "@lounge/shell/mpris-mapping";
import type { PlayerHost } from "@lounge/shell/mpris-player";
// Type-only on purpose: `dbus-next` is loaded dynamically inside `startMpris`,
// on Linux only, so a non-Linux launch never requires it.
import type { MessageBus, Variant } from "dbus-next";

import type { RootHost } from "./mpris-root";

/** The `dbus-next` module, as the dynamic loader hands it over. */
type DbusModule = typeof import("dbus-next");

/** The production loader: the module's single dynamic import, Linux only. */
const loadDbusModule = async (): Promise<DbusModule> =>
  await import("dbus-next");

const BUS_NAME = "org.mpris.MediaPlayer2.lounge_music";
const ROOT_PATH = "/org/mpris/MediaPlayer2";
/**
 * A position jump at least this big is a seek, not a timeupdate.
 *
 * `timeupdate` arrives about once a second while playing and can be throttled
 * further in a hidden window, so the bar sits well above a normal step and
 * below any seek a user would make.
 */
const SEEK_DETECTION_MICROS = 3_000_000;

/** Everything the D-Bus interfaces need from the app, injected by `index.ts`. */
export interface MprisDeps extends RootHost {
  /** `core.store`: the only source of playback state. */
  readonly stateStore: LoungeStore;
  /**
   * Whether a live music window would receive a command right now.
   *
   * The transport seam's own targeting rule: capabilities are claimed only
   * while a command would actually land somewhere.
   */
  readonly hasTransportTarget: () => boolean;
  /** The `playback-command` path (`<video>` properties), for seek and volume. */
  readonly sendPlayback: (command: PlaybackCommand) => void;
  /** The `transport-command` path (the page's media session), for play/pause. */
  readonly sendTransport: (action: TransportAction) => void;
  /**
   * Loads `dbus-next`. Defaults to the dynamic import; injected so tests can
   * prove it stays unloaded on non-Linux platforms and observe a load failure
   * without a real module.
   */
  readonly loadDbus?: () => Promise<DbusModule>;
}

/** A running player on the bus; `dispose` is the only teardown entry point. */
export interface MprisService {
  readonly dispose: () => void;
}

/** The `a{sv}` metadata dictionary, as the player interface builds it. */
type MprisMetadataDict = Record<string, Variant<unknown>>;

/**
 * One value a `PropertiesChanged` signal carries for this player: the status
 * string, the volume, the capability flags, or the metadata dictionary.
 */
type MprisPropertyValue = boolean | number | MprisMetadataDict | string;

/**
 * The changed subset of two property sets, keyed by bus property name.
 *
 * Only what actually moved is emitted: a `timeupdate` changes `Position` alone,
 * which MPRIS does not report through `PropertiesChanged` (jumps go out as
 * `Seeked` instead), so most store updates emit nothing at all.
 */
const toChangedProperties = (
  previous: MprisProperties,
  next: MprisProperties,
  /** Builds the `a{sv}` metadata dictionary; injected because it makes D-Bus
   * `Variant` values, so it lives with the bus interfaces, not here. */
  metadataDictOf: (metadata: MprisMetadata) => MprisMetadataDict
): Record<string, MprisPropertyValue> => {
  const changed: Record<string, MprisPropertyValue> = {};

  if (previous.playbackStatus !== next.playbackStatus) {
    changed.PlaybackStatus = next.playbackStatus;
  }
  if (previous.volume !== next.volume) {
    changed.Volume = next.volume;
  }
  // An identical reference is the subscriber's memo saying "the track and the
  // duration have not moved": the dicts cannot differ, so the stringify
  // comparison (the expensive part of this diff) is skipped entirely.
  if (
    previous.metadata !== next.metadata &&
    JSON.stringify(previous.metadata) !== JSON.stringify(next.metadata)
  ) {
    changed.Metadata = metadataDictOf(next.metadata);
  }

  const names: readonly (readonly [
    keyof MprisProperties["capabilities"],
    string,
  ])[] = [
    ["canGoNext", "CanGoNext"],
    ["canGoPrevious", "CanGoPrevious"],
    ["canPause", "CanPause"],
    ["canPlay", "CanPlay"],
    ["canSeek", "CanSeek"],
  ];
  for (const [capability, propertyName] of names) {
    if (previous.capabilities[capability] !== next.capabilities[capability]) {
      changed[propertyName] = next.capabilities[capability];
    }
  }

  return changed;
};

/**
 * Exports the interfaces and starts mirroring the store onto them.
 *
 * Resolves `undefined` (after a warning) when the platform has no session bus,
 * the bus library cannot load, or the name belongs to another client: a desktop
 * without MPRIS is a degraded app, never a broken one.
 */
export const startMpris = async (
  deps: MprisDeps
): Promise<MprisService | undefined> => {
  // First gate, before anything loads: `dbus-next` (and with it the two
  // interface modules, whose classes extend its `Interface`) stays out of a
  // Windows or macOS launch entirely.
  if (process.platform !== "linux") {
    console.info("[lounge-music] MPRIS skipped (not a Linux session bus)");
    return undefined;
  }

  let dbus: DbusModule;
  try {
    dbus = await (deps.loadDbus ?? loadDbusModule)();
  } catch (error: unknown) {
    console.warn(
      "[lounge-music] dbus-next could not be loaded; continuing without MPRIS",
      error
    );
    return undefined;
  }

  // Loaded with the bus library, after the gates above: the class bodies
  // reference `dbus-next` at module-eval time, so they cannot be imported
  // before it.
  const { MprisPlayerInterface, toMetadataDict } =
    await import("@lounge/shell/mpris-player");
  const { MprisRootInterface } = await import("./mpris-root");

  let bus: MessageBus;
  try {
    bus = dbus.sessionBus();
  } catch (error: unknown) {
    console.warn(
      "[lounge-music] no D-Bus session bus; continuing without MPRIS",
      error
    );
    return undefined;
  }

  // Attached before anything can fail: an unhandled `error` event on the bus
  // would otherwise reject nothing and take the main process down.
  bus.on("error", (error: unknown) => {
    console.warn("[lounge-music] MPRIS bus error", error);
  });

  const propertiesOf = (): MprisProperties =>
    toMprisProperties(deps.stateStore.get(), deps.hasTransportTarget());

  const changedPropertiesOf = (
    previous: MprisProperties,
    next: MprisProperties
  ): Record<string, MprisPropertyValue> =>
    toChangedProperties(previous, next, toMetadataDict);

  const playerHost: PlayerHost = {
    properties: propertiesOf,
    seekBy: (offsetSeconds) => {
      // MPRIS offsets are relative; the element takes an absolute position and
      // clamps it to the media itself.
      const current = deps.stateStore.get().playback.currentTime;
      deps.sendPlayback({
        seconds: Math.max(0, current + offsetSeconds),
        type: "seek",
      });
    },
    setPosition: (trackId, positionSeconds) => {
      // The spec says to ignore a position for a track we no longer play.
      const playing = toMprisProperties(deps.stateStore.get(), false);
      if (trackId !== playing.metadata.trackId) {
        return;
      }
      deps.sendPlayback({
        seconds: Math.max(0, positionSeconds),
        type: "seek",
      });
    },
    setVolume: (level) => {
      deps.sendPlayback({ type: "volume", value: clampLevel(level) });
    },
    transport: (action) => {
      deps.sendTransport(action);
    },
  };

  const root = new MprisRootInterface(deps);
  const player = new MprisPlayerInterface(playerHost);

  try {
    bus.export(ROOT_PATH, root);
    bus.export(ROOT_PATH, player);
    const reply = await bus.requestName(BUS_NAME, dbus.NameFlag.DO_NOT_QUEUE);
    if (
      reply !== dbus.RequestNameReply.PRIMARY_OWNER &&
      reply !== dbus.RequestNameReply.ALREADY_OWNER
    ) {
      console.warn(
        `[lounge-music] MPRIS name ${BUS_NAME} is taken (reply ${reply}); continuing without a media controller`
      );
      bus.disconnect();
      return undefined;
    }
  } catch (error: unknown) {
    console.warn(
      "[lounge-music] MPRIS could not reach the session bus; continuing without a media controller",
      error
    );
    try {
      bus.disconnect();
    } catch (disconnectError: unknown) {
      console.warn("[lounge-music] MPRIS disconnect failed", disconnectError);
    }
    return undefined;
  }

  let previous = propertiesOf();
  // Metadata memo, keyed on what can move it: the track reference and the
  // playback duration. A `timeupdate` tick moves neither, so it reuses the
  // last metadata object — no thumbnail re-parse, and the identical reference
  // lets the diff below skip its `JSON.stringify` comparison.
  let lastTrack = deps.stateStore.get().track;
  let lastDuration = deps.stateStore.get().playback.duration;
  const unsubscribe = deps.stateStore.subscribe(() => {
    const state = deps.stateStore.get();
    const metadataChanged =
      state.track !== lastTrack || state.playback.duration !== lastDuration;
    lastTrack = state.track;
    lastDuration = state.playback.duration;
    const next = toMprisProperties(
      state,
      deps.hasTransportTarget(),
      metadataChanged ? undefined : previous.metadata
    );
    const jumped =
      Math.abs(next.positionMicros - previous.positionMicros) >=
      SEEK_DETECTION_MICROS;
    const changed = changedPropertiesOf(previous, next);
    previous = next;

    if (Object.keys(changed).length > 0) {
      dbus.interface.Interface.emitPropertiesChanged(player, changed, []);
    }
    // A position the app did not ask for can only come from the page itself
    // (the user seeking in the YouTube Music UI), which is what `Seeked` is for.
    if (jumped) {
      player.Seeked(next.positionMicros);
    }
  });

  console.info(`[lounge-music] MPRIS player exported as ${BUS_NAME}`);

  let disposed = false;
  return {
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      unsubscribe();
      try {
        bus.unexport(ROOT_PATH, player);
        bus.unexport(ROOT_PATH, root);
        bus.disconnect();
      } catch (error: unknown) {
        console.warn("[lounge-music] MPRIS teardown failed", error);
      }
    },
  };
};
