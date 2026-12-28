/**
 * The narrow room abstraction the session talks to.
 *
 * The production adapter wraps Trystero 0.27 over its default public Nostr
 * signaling relays, with werift providing the WebRTC engine in the main
 * process. Unit tests substitute an in-memory fake room, so the protocol and
 * host-handoff state machine do not need the network.
 */
import { joinRoom } from "trystero";
import { RTCPeerConnection as WeriftPeerConnection } from "werift";

export interface PartySelf {
  readonly peerId: string;
  readonly userId: string;
}

export interface PartyMessageContext {
  readonly peerId: string;
  readonly userId: string;
}

export interface PartyAction<T> {
  readonly send: (
    data: T,
    options?: { readonly target?: string }
  ) => Promise<void>;
  readonly onMessage: (
    handler: (data: T, context: PartyMessageContext) => unknown
  ) => () => void;
}

export interface PartyStateContext<T> {
  readonly peerId?: string;
  readonly prev: T;
  readonly userId: string;
}

export interface PartyState<T> {
  readonly get: () => T;
  readonly set: (next: T | ((prev: T) => T)) => Promise<void>;
  readonly onChange: (
    handler: (value: T, context: PartyStateContext<T>) => unknown,
    options?: { readonly replay?: boolean }
  ) => () => void;
}

export interface PartyUserStateContext<T> {
  readonly prev: T;
  readonly removed?: boolean;
  readonly self?: boolean;
  readonly userId: string;
}

export interface PartyUserState<T> {
  readonly get: (id?: string) => T;
  readonly getAll: () => Readonly<Record<string, T>>;
  readonly set: (next: T) => Promise<void>;
  readonly onChange: (
    handler: (
      value: T | undefined,
      context: PartyUserStateContext<T>
    ) => unknown,
    options?: { readonly replay?: boolean }
  ) => () => void;
}

export interface PartyRoomError {
  readonly code: string;
  readonly message: string;
}

export interface PartyStateConfig<T> {
  readonly maxBytes?: number;
  readonly validate?: (next: T, context: PartyStateContext<T>) => boolean;
}

export interface PartyUserStateConfig<T> {
  readonly maxBytes?: number;
  readonly validate?: (next: T, context: PartyUserStateContext<T>) => boolean;
}

export interface PartyRoom {
  readonly getSelf: () => Promise<PartySelf>;
  /** Connected user ids, excluding the local user. */
  readonly getUsers: () => readonly string[];
  readonly makeAction: <T>(namespace: string) => PartyAction<T>;
  readonly makeState: <T>(
    namespace: string,
    initial: T,
    config?: PartyStateConfig<T>
  ) => PartyState<T>;
  readonly makeUserState: <T>(
    namespace: string,
    initial: T,
    config?: PartyUserStateConfig<T>
  ) => PartyUserState<T>;
  readonly onUserJoin: (
    handler: (context: { readonly userId: string }) => unknown,
    options?: { readonly replay?: boolean }
  ) => () => void;
  readonly onUserLeave: (
    handler: (context: { readonly userId: string }) => unknown
  ) => () => void;
  readonly onError: (handler: (error: PartyRoomError) => unknown) => () => void;
  readonly ping: (userId: string) => Promise<number>;
  readonly leave: () => Promise<void>;
}

export interface TurnServer {
  readonly urls: readonly string[];
  readonly username?: string;
  readonly credential?: string;
}

export interface PartyRoomOptions {
  readonly appId: string;
  readonly relayUrls?: readonly string[];
  readonly turn?: readonly TurnServer[];
}

export type JoinPartyRoom = (
  roomCode: string,
  options: PartyRoomOptions
) => PartyRoom;

/**
 * Adapts Trystero's room to the session's interface.
 *
 * Trystero's state/action types are constrained to its JSON serialisable
 * shapes; this module already validates all protocol values at the boundary, so
 * the adapter is the one place that bridges those compile-time generics.
 */
/* oxlint-disable anti-slop/no-chained-type-assertions -- SAFETY: this adapter is the single boundary between Trystero's generic types and the validated protocol types. */
/* oxlint-disable promise/prefer-await-to-callbacks -- Trystero exposes listener callbacks throughout its API. */
export const createTrysteroPartyRoom = (
  roomCode: string,
  options: PartyRoomOptions
): PartyRoom => {
  // SAFETY: werift implements the W3C RTCPeerConnection surface Trystero uses.
  // The DOM type includes static helpers we do not exercise here, so the cast
  // narrows to Trystero's structural requirement at this one boundary.
  const rtcPolyfill =
    WeriftPeerConnection as unknown as typeof RTCPeerConnection;
  const room = joinRoom(
    {
      appId: options.appId,
      identity: "none",
      ...(options.relayUrls !== undefined && options.relayUrls.length > 0
        ? { relayConfig: { urls: [...options.relayUrls] } }
        : {}),
      rtcPolyfill,
      ...(options.turn !== undefined && options.turn.length > 0
        ? {
            turnConfig: options.turn.map((server) => ({
              urls: [...server.urls],
              ...(server.username === undefined
                ? {}
                : { username: server.username }),
              ...(server.credential === undefined
                ? {}
                : { credential: server.credential }),
            })),
          }
        : {}),
    },
    roomCode
  );

  return {
    getSelf: async () => {
      const self = await room.getSelf();
      return { peerId: self.peerId, userId: self.userId };
    },
    getUsers: () => Object.keys(room.getUsers()),
    // SAFETY: callers validate every payload against the protocol schemas.
    makeAction: <T>(namespace: string) =>
      room.makeAction(namespace) as unknown as PartyAction<T>,
    // SAFETY: protocol validators guard values at the state boundary.
    makeState: <T>(
      namespace: string,
      initial: T,
      config?: PartyStateConfig<T>
    ) =>
      room.makeState(
        namespace,
        initial as never,
        config as never
      ) as unknown as PartyState<T>,
    // SAFETY: protocol validators guard values at the state boundary.
    makeUserState: <T>(
      namespace: string,
      initial: T,
      config?: PartyUserStateConfig<T>
    ) =>
      room.makeUserState(
        namespace,
        initial as never,
        config as never
      ) as unknown as PartyUserState<T>,
    onUserJoin: (handler, joinOptions) => room.onUserJoin(handler, joinOptions),
    onUserLeave: (handler) => room.onUserLeave(handler),
    onError: (handler) =>
      room.onError((error) => {
        handler({ code: error.code, message: error.message });
      }),
    ping: (userId) => room.ping(userId),
    leave: () => room.leave(),
  };
};
