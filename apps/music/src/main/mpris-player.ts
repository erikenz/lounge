/**
 * `org.mpris.MediaPlayer2.Player` — playback state, metadata and the commands a
 * desktop shell or `playerctl` can send.
 *
 * Every value comes from `mpris-mapping.ts` (which is unit-tested) and every
 * command goes back through the app's existing delivery paths: play/pause and
 * next/previous are `transport-command`s for the page's own media session,
 * seek/volume are `playback-command`s for the `<video>` element. Nothing here
 * scrapes the page.
 *
 * `LoopStatus` and `Shuffle` are readable but not writable — the store keeps no
 * repeat/shuffle state — so a client's `Set` is refused instead of accepted and
 * silently dropped. `CanSetLoopStatus` / `CanSetShuffle` are this app's own
 * read-only extensions reporting that refusal up front; they are not in the
 * MPRIS specification.
 */

import type { TransportAction } from "@lounge/ipc";
import { interface as dbusInterface, Variant } from "dbus-next";

import type { MprisMetadata, MprisProperties } from "./mpris-mapping";
import { fromMicros } from "./mpris-mapping";

/** Bus interface name this file implements. */
export const PLAYER_INTERFACE = "org.mpris.MediaPlayer2.Player";

/**
 * Normal speed. The store carries no rate at all (a plugin sets the element's
 * rate directly), so the player advertises the one rate it can honestly promise.
 */
const RATE = 1;

/** Everything the player interface needs from the app. */
export interface PlayerHost {
  /** The current mapping of the store, read fresh on every property read. */
  readonly properties: () => MprisProperties;
  /** Relative seek, in seconds (negative rewinds). */
  readonly seekBy: (offsetSeconds: number) => void;
  /** Absolute seek, in seconds, guarded by the track id the client believes in. */
  readonly setPosition: (trackId: string, positionSeconds: number) => void;
  /** The element's 0..1 level. */
  readonly setVolume: (level: number) => void;
  /** One media-session action for the page to perform itself. */
  readonly transport: (action: TransportAction) => void;
}

/**
 * `Metadata` as the `a{sv}` dictionary clients read.
 *
 * Signatures are the ones the MPRIS metadata spec fixes: the track id is an
 * object path, the length is a signed 64-bit microsecond count, the artist list
 * is a string array. A value the track does not have is left out of the
 * dictionary rather than sent empty; a shell treats a missing key as unknown.
 */
export const toMetadataDict = (
  metadata: MprisMetadata
): Record<string, Variant<unknown>> => {
  const dict: Record<string, Variant<unknown>> = {
    "mpris:trackid": new Variant("o", metadata.trackId),
    "xesam:artist": new Variant("as", [...metadata.artists]),
    "xesam:title": new Variant("s", metadata.title),
  };
  if (metadata.lengthMicros > 0) {
    dict["mpris:length"] = new Variant("x", metadata.lengthMicros);
  }
  if (metadata.artUrl !== null) {
    dict["mpris:artUrl"] = new Variant("s", metadata.artUrl);
  }
  return dict;
};

export class MprisPlayerInterface extends dbusInterface.Interface {
  private readonly host: PlayerHost;

  readonly LoopStatus = "None";

  readonly Shuffle = false;

  readonly CanSetLoopStatus = false;

  readonly CanSetShuffle = false;

  readonly Rate = RATE;

  readonly MinimumRate = RATE;

  readonly MaximumRate = RATE;

  readonly CanControl = true;

  constructor(host: PlayerHost) {
    super(PLAYER_INTERFACE);
    this.host = host;
  }

  get PlaybackStatus(): string {
    return this.host.properties().playbackStatus;
  }

  get Metadata(): Record<string, Variant<unknown>> {
    return toMetadataDict(this.host.properties().metadata);
  }

  get Position(): number {
    return this.host.properties().positionMicros;
  }

  get Volume(): number {
    return this.host.properties().volume;
  }

  set Volume(level: number) {
    this.host.setVolume(level);
  }

  get CanPlay(): boolean {
    return this.host.properties().capabilities.canPlay;
  }

  get CanPause(): boolean {
    return this.host.properties().capabilities.canPause;
  }

  get CanGoNext(): boolean {
    return this.host.properties().capabilities.canGoNext;
  }

  get CanGoPrevious(): boolean {
    return this.host.properties().capabilities.canGoPrevious;
  }

  get CanSeek(): boolean {
    return this.host.properties().capabilities.canSeek;
  }

  Next(): void {
    this.host.transport("next");
  }

  Previous(): void {
    this.host.transport("previous");
  }

  Play(): void {
    this.host.transport("play");
  }

  Pause(): void {
    this.host.transport("pause");
  }

  /** The one action MPRIS has and the media session does not: pick by state. */
  PlayPause(): void {
    const playing = this.host.properties().playbackStatus === "Playing";
    this.host.transport(playing ? "pause" : "play");
  }

  /** The page's media session has no stop: stopping means pausing. */
  Stop(): void {
    this.host.transport("pause");
  }

  /** `int64` arrives from `dbus-next` as a bigint; the host takes microseconds. */
  Seek(offsetMicros: number | bigint): void {
    this.host.seekBy(fromMicros(offsetMicros));
  }

  SetPosition(trackId: string, positionMicros: number | bigint): void {
    this.host.setPosition(trackId, fromMicros(positionMicros));
  }

  /**
   * Returns the position: `dbus-next` sends a signal method's return value, so
   * the body is deliberate and needs no instance state.
   */
  // oxlint-disable-next-line class-methods-use-this
  Seeked(positionMicros: number): number {
    return positionMicros;
  }
}

MprisPlayerInterface.configureMembers({
  methods: {
    Next: {},
    Pause: {},
    Play: {},
    PlayPause: {},
    Previous: {},
    Seek: { inSignature: "x" },
    SetPosition: { inSignature: "ox" },
    Stop: {},
  },
  properties: {
    CanControl: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanGoNext: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanGoPrevious: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanPause: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanPlay: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanSeek: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanSetLoopStatus: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanSetShuffle: { access: dbusInterface.ACCESS_READ, signature: "b" },
    LoopStatus: { access: dbusInterface.ACCESS_READ, signature: "s" },
    MaximumRate: { access: dbusInterface.ACCESS_READ, signature: "d" },
    Metadata: { access: dbusInterface.ACCESS_READ, signature: "a{sv}" },
    MinimumRate: { access: dbusInterface.ACCESS_READ, signature: "d" },
    PlaybackStatus: { access: dbusInterface.ACCESS_READ, signature: "s" },
    Position: { access: dbusInterface.ACCESS_READ, signature: "x" },
    Rate: { access: dbusInterface.ACCESS_READ, signature: "d" },
    Shuffle: { access: dbusInterface.ACCESS_READ, signature: "b" },
    Volume: { access: dbusInterface.ACCESS_READWRITE, signature: "d" },
  },
  signals: { Seeked: { signature: "x" } },
});
