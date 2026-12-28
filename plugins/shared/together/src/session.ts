/**
 * The Together session engine.
 *
 * The host is the single sequencer for playback and queue mutations; every
 * member keeps a replica of the host's signed state and converges its local
 * player to the host's clock. A host that goes away is replaced after a grace
 * period by the next connected member in join order, using a higher epoch so
 * lingering/stale host writes can never win.
 */
import type { LoungeState, LoungeStore, Track } from "@lounge/core";
import type { TransportSeam } from "@lounge/plugin-kit";
// oxlint-disable promise/prefer-await-to-callbacks -- Trystero/room APIs expose listener callbacks.
// oxlint-disable promise/avoid-new -- Waiting for an async room-state sync with a timeout uses a promise race.
// oxlint-disable eslint/complexity -- The session is one protocol state machine; splitting every transition harms readability.

import { normalizeRoomCode, generateRoomCode } from "./codes";
import type { TogetherConfig } from "./config";
import { readTurnSettings, parseUrlList } from "./config";
import {
  renderTogetherPageScript,
  renderTogetherTeardownScript,
} from "./page-script";
import { fetchPlaylistEntries, parsePlaylistId } from "./playlist";
import {
  MAX_QUEUE_ITEMS,
  memberStateSchema,
  playbackStateSchema,
  roomModeSchema,
  roomStateSchema,
  controlRequestSchema,
  tickSchema,
  MAX_TITLE_LENGTH,
  MAX_AUTHOR_LENGTH,
} from "./protocol";
import type {
  ControlRequest,
  MemberState,
  PanelParticipant,
  PanelPrompt,
  PanelView,
  PlaybackState,
  QueueItem,
  RoomMode,
  RoomState,
  Tick,
} from "./protocol";
import {
  appendQueueItems,
  moveQueueItem,
  queueItemFromTrack,
  removeFirstByVideoId,
  removeQueueItem,
  sanitizeQueueItem,
  takeFirstQueueItem,
  takeQueueItem,
} from "./queue";
import type {
  JoinPartyRoom,
  PartyAction,
  PartyRoom,
  PartySelf,
  PartyState,
  PartyUserState,
} from "./room";
import {
  expectedPosition,
  isNearTrackEnd,
  isSeekJump,
  needsDriftCorrection,
} from "./sync";
import type { TickClock } from "./sync";

export const APP_ID = "erikenz.github.io/lounge/together";
export const HOST_GRACE_MS = 15_000;
export const HOST_LEAVE_GRACE_MS = 1500;
export const JOIN_TIMEOUT_MS = 15_000;
export const NAVIGATION_TIMEOUT_MS = 20_000;
const HEARTBEAT_MS = 1000;
const PING_INTERVAL_MS = 5000;
const APPLY_SETTLE_MS = 700;
const START_SETTLE_MS = 450;
const ENDED_IGNORE_MS = 3000;
const ENDED_RESTORE_DELAY_MS = 2200;
const PROMPT_PLAY_TIMEOUT_MS = 5000;
const MAX_NOTICE_LENGTH = 200;

export interface SessionPlaybackControl {
  readonly seek: (seconds: number) => void;
  readonly setSpeed: (rate: number) => void;
}

export interface SessionDeps {
  readonly stateStore: LoungeStore;
  readonly transport: TransportSeam;
  readonly playback: SessionPlaybackControl;
  readonly injectPage: (script: string) => Promise<void>;
  readonly notifyPrompt: () => void;
  readonly readConfig: () => TogetherConfig;
  readonly writeNickname: (nickname: string) => void;
  readonly joinPartyRoom: JoinPartyRoom;
  readonly makeId: () => string;
  readonly getCookieString: () => Promise<string>;
  readonly appId?: string;
}

interface LocalSnapshot {
  readonly videoId: string | null;
  readonly paused: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly at: number;
}

interface PendingNavigation {
  readonly item: QueueItem;
  readonly startPosition: number;
  readonly shouldPlay: boolean;
  readonly fromHost: boolean;
  readonly startedAt: number;
  retries: number;
}

type Role = "member" | "host" | "none";

interface PlaylistImportResult {
  readonly added?: number;
  readonly error?: string;
  readonly ok: boolean;
}

const EMPTY_LOCAL: LocalSnapshot = {
  videoId: null,
  paused: true,
  currentTime: 0,
  duration: 0,
  at: 0,
};

const nowMs = (): number => Date.now();

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const trimNotice = (message: string): string =>
  message.length > MAX_NOTICE_LENGTH
    ? `${message.slice(0, MAX_NOTICE_LENGTH - 1)}…`
    : message;

const readStringField = (value: unknown, key: string): string | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const entry = Object.entries(value).find(([name]) => name === key);
  return typeof entry?.[1] === "string" ? entry[1] : undefined;
};

const readNumberField = (value: unknown, key: string): number | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const entry = Object.entries(value).find(([name]) => name === key);
  return typeof entry?.[1] === "number" ? entry[1] : undefined;
};

const readChoice = (value: unknown): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  return readStringField(value, "choice");
};

const readQueueMove = (
  value: unknown
): { readonly delta: number; readonly id: string } | undefined => {
  const id = readStringField(value, "id");
  const delta = readNumberField(value, "delta");
  if (id === undefined || delta === undefined) {
    return undefined;
  }
  if (!Number.isFinite(delta) || delta === 0) {
    return undefined;
  }
  return { delta: Math.sign(delta), id };
};

const snapshotLocal = (state: LoungeState, at: number): LocalSnapshot => ({
  at,
  currentTime: state.playback.currentTime,
  duration: state.playback.duration,
  paused: state.playback.paused,
  videoId: state.track?.videoId ?? null,
});

const validateRoomState = (
  next: RoomState | null,
  context: { readonly prev: RoomState | null; readonly userId: string }
): boolean => {
  if (next === null) {
    return false;
  }
  if (!roomStateSchema.safeParse(next).success) {
    return false;
  }
  const { prev } = context;
  if (prev === null) {
    return next.hostId === context.userId;
  }
  if (next.epoch < prev.epoch) {
    return false;
  }
  if (next.epoch === prev.epoch) {
    return next.hostId === prev.hostId && context.userId === prev.hostId;
  }
  return next.hostId === context.userId && context.userId !== prev.hostId;
};

const validatePlaybackState = (
  next: PlaybackState | null,
  context: { readonly prev: PlaybackState | null; readonly userId: string }
): boolean => {
  if (next === null) {
    return false;
  }
  if (!playbackStateSchema.safeParse(next).success) {
    return false;
  }
  const { prev } = context;
  if (prev === null) {
    return next.hostId === context.userId;
  }
  if (next.epoch < prev.epoch) {
    return false;
  }
  if (next.epoch === prev.epoch) {
    return next.hostId === prev.hostId && context.userId === prev.hostId;
  }
  return next.hostId === context.userId;
};

const ignoreRejection = (): undefined => undefined;

export class TogetherSession {
  readonly #deps: SessionDeps;
  readonly #appId: string;
  #phase: "idle" | "joining" | "hosting" | "joined" = "idle";
  #role: Role = "none";
  #room: PartyRoom | null = null;
  #self: PartySelf | null = null;
  #stateRoom: PartyState<RoomState | null> | null = null;
  #statePlayback: PartyState<PlaybackState | null> | null = null;
  #stateMember: PartyUserState<MemberState> | null = null;
  #actionTick: PartyAction<Tick> | null = null;
  #actionControl: PartyAction<ControlRequest> | null = null;
  #actionSync: PartyAction<null> | null = null;
  #actionHostLeft: PartyAction<null> | null = null;
  #actionEnded: PartyAction<null> | null = null;
  readonly #unsubs: (() => void)[] = [];
  readonly #stateStoreUnsub: () => void;
  #roomCode: string | null = null;
  #roomState: RoomState | null = null;
  #playbackState: PlaybackState | null = null;
  #activeItem: QueueItem | null = null;
  #clock: (TickClock & { readonly item: QueueItem }) | null = null;
  #nickname: string;
  #revision = 0;
  #hostLostAt: number | null = null;
  #hostLeaving = false;
  #hostTelemetry = false;
  #hostGraceMs = HOST_GRACE_MS;
  #rttMs: number | null = null;
  #lastPingAt = 0;
  #pingInFlight = false;
  #prompt: PanelPrompt | null = null;
  #notice: string | null = null;
  #error: string | null = null;
  #pending: PendingNavigation | null = null;
  #pendingTimer: ReturnType<typeof setTimeout> | undefined;
  #promptPlayItemId: string | null = null;
  #promptPlayAt: number | null = null;
  #suppressUntil = 0;
  #ignoreLocalTrackUntil = 0;
  #localEndedAt: number | null = null;
  #hostAutoSuppressUntil = 0;
  #appliedSpeedVideoId: string | null = null;
  #lastLocal: LocalSnapshot = EMPTY_LOCAL;
  #interval: ReturnType<typeof setInterval> | undefined;
  #joinTimer: ReturnType<typeof setTimeout> | undefined;
  #restoreTimer: ReturnType<typeof setTimeout> | undefined;
  #attempt = 0;
  #disposed = false;

  constructor(deps: SessionDeps) {
    this.#deps = deps;
    this.#appId = deps.appId ?? APP_ID;
    this.#nickname = deps.readConfig().nickname;
    this.#stateStoreUnsub = deps.stateStore.subscribe((state) => {
      this.#onLocalState(state);
    });
  }

  get phase(): string {
    return this.#phase;
  }

  getView(): PanelView {
    const state = this.#deps.stateStore.get();
    const room = this.#roomState;
    const selfId = this.#self?.userId ?? null;
    const isHost = this.#role === "host";
    const hostReconnecting = this.#hostTelemetry;
    const mode = room?.mode ?? "open";
    const connected = new Set(this.#connectedUsers());
    if (selfId !== null) {
      connected.add(selfId);
    }
    const profiles = this.#stateMember?.getAll() ?? {};
    const order = room?.joinOrder ?? [];
    const ids = new Set<string>(order);
    for (const id of connected) {
      ids.add(id);
    }
    if (room?.hostId !== undefined) {
      ids.add(room.hostId);
    }
    if (selfId !== null) {
      ids.add(selfId);
    }
    const participants: PanelParticipant[] = [...ids]
      .map((userId) => {
        const profile = profiles[userId];
        const nickname =
          userId === selfId ? this.#nickname : (profile?.nickname ?? "Guest");
        return {
          isHost: userId === room?.hostId,
          nickname,
          online: connected.has(userId),
          userId,
        };
      })
      .toSorted((left, right) => {
        const leftIndex = order.indexOf(left.userId);
        const rightIndex = order.indexOf(right.userId);
        if (leftIndex !== -1 && rightIndex !== -1) {
          return leftIndex - rightIndex;
        }
        if (leftIndex !== -1) {
          return -1;
        }
        if (rightIndex !== -1) {
          return 1;
        }
        return left.userId.localeCompare(right.userId);
      });
    const local =
      state.track === null
        ? null
        : {
            author: state.track.author,
            paused: state.playback.paused,
            title: state.track.title,
            videoId: state.track.videoId,
          };
    const inRoom = this.#phase === "hosting" || this.#phase === "joined";
    const interactive = inRoom && !hostReconnecting;
    return {
      canControl: interactive && (isHost || mode === "open"),
      canAddQueue:
        interactive && (isHost || mode === "open" || mode === "host-dj"),
      canEditQueue: interactive && (isHost || mode === "open"),
      current: this.#activeItem,
      error: this.#error,
      hostId: room?.hostId ?? null,
      hostReconnecting,
      isHost,
      local,
      mode,
      nickname: this.#nickname,
      notice: this.#notice,
      participants,
      phase: this.#phase,
      prompt: this.#prompt,
      queue: room?.queue ?? [],
      roomCode: this.#roomCode,
      rttMs: this.#rttMs,
      selfId,
    };
  }

  async handlePanelAction(
    action: string,
    value?: unknown
  ): Promise<
    PanelView | PlaylistImportResult | { readonly ok: boolean } | undefined
  > {
    switch (action) {
      case "get-view": {
        return this.getView();
      }
      case "create-room": {
        await this.createRoom();
        return undefined;
      }
      case "join-room": {
        const code = normalizeRoomCode(readStringField(value, "code") ?? "");
        if (code === undefined) {
          throw new Error("Enter a valid room code.");
        }
        await this.joinRoom(code);
        return undefined;
      }
      case "leave-room": {
        await this.leaveRoom();
        return undefined;
      }
      case "end-room": {
        await this.endRoom();
        return undefined;
      }
      case "set-nickname": {
        const nickname = (readStringField(value, "nickname") ?? "").trim();
        if (nickname.length === 0 || nickname.length > 32) {
          throw new Error("Nickname must be 1 to 32 characters.");
        }
        this.#deps.writeNickname(nickname);
        this.#nickname = nickname;
        void this.#publishMemberState();
        return undefined;
      }
      case "set-mode": {
        const parsed = roomModeSchema.safeParse(value);
        if (!parsed.success) {
          throw new Error("Unknown room mode.");
        }
        await this.#setMode(parsed.data);
        return undefined;
      }
      case "prompt-choice": {
        const choice = readChoice(value);
        if (choice !== "play" && choice !== "queue" && choice !== "cancel") {
          throw new Error("Unknown prompt choice.");
        }
        this.#resolvePrompt(choice);
        return undefined;
      }
      case "toggle-playback": {
        this.#togglePlayback();
        return undefined;
      }
      case "advance": {
        this.#requestAdvance();
        return undefined;
      }
      case "queue-play": {
        const id = readStringField(value, "id");
        if (id !== undefined) {
          this.#requestQueuePlay(id);
        }
        return undefined;
      }
      case "queue-remove": {
        const id = readStringField(value, "id");
        if (id !== undefined) {
          this.#requestQueueRemove(id);
        }
        return undefined;
      }
      case "queue-move": {
        const move = readQueueMove(value);
        if (move !== undefined) {
          this.#requestQueueMove(move.id, move.delta);
        }
        return undefined;
      }
      case "queue-clear": {
        this.#requestQueueClear();
        return undefined;
      }
      case "import-playlist": {
        const url = readStringField(value, "url") ?? "";
        return await this.#importPlaylist(url);
      }
      case "dismiss-notice": {
        this.#notice = null;
        return undefined;
      }
      case "page-ended": {
        this.#onPageEnded();
        return undefined;
      }
      default: {
        throw new Error(`Unknown Together action "${action}".`);
      }
    }
  }

  async createRoom(): Promise<void> {
    if (this.#disposed) {
      return;
    }
    if (this.#phase !== "idle") {
      throw new Error("Leave the current room before creating another.");
    }
    this.#resetMessages();
    const attempt = this.#nextAttempt();
    const code = generateRoomCode();
    this.#phase = "joining";
    try {
      await this.#openRoom(code, attempt);
    } catch (error: unknown) {
      if (attempt === this.#attempt) {
        this.#failStart(errorMessage(error));
      }
      return;
    }
    if (attempt !== this.#attempt || this.#self === null) {
      return;
    }
    const selfId = this.#self.userId;
    const local = this.#deps.stateStore.get();
    const initialRoom: RoomState = {
      epoch: 1,
      hostId: selfId,
      joinOrder: [selfId],
      mode: "open",
      queue: [],
      version: 1,
    };
    const initialPlayback: PlaybackState = {
      epoch: 1,
      hostId: selfId,
      item:
        local.track === null
          ? null
          : queueItemFromTrack(local.track, this.#deps.makeId()),
      paused: local.playback.paused,
      position: local.playback.currentTime,
      revision: 1,
      updatedAt: nowMs(),
      version: 1,
    };
    this.#role = "host";
    this.#phase = "hosting";
    this.#roomCode = code;
    this.#roomState = initialRoom;
    this.#playbackState = initialPlayback;
    this.#activeItem = initialPlayback.item;
    this.#revision = 1;
    this.#lastLocal = snapshotLocal(local, nowMs());
    this.#appliedSpeedVideoId = initialPlayback.item?.videoId ?? null;
    this.#deps.playback.setSpeed(1);
    this.#error = null;
    this.#prompt = null;
    this.#clock = null;
    this.#hostLostAt = null;
    this.#hostLeaving = false;
    this.#hostTelemetry = false;
    this.#hostGraceMs = HOST_GRACE_MS;
    this.#startInterval();
    try {
      await this.#stateRoom?.set(initialRoom);
      await this.#statePlayback?.set(initialPlayback);
      await this.#publishMemberState();
    } catch (error: unknown) {
      this.#setError(`Could not start the room: ${errorMessage(error)}`);
    }
    if (this.#role !== "host") {
      return;
    }
    this.#sendTick();
  }

  async joinRoom(code: string): Promise<void> {
    if (this.#disposed) {
      return;
    }
    if (this.#phase !== "idle") {
      throw new Error("Leave the current room before joining another.");
    }
    this.#resetMessages();
    const attempt = this.#nextAttempt();
    this.#phase = "joining";
    this.#roomCode = code;
    try {
      await this.#openRoom(code, attempt);
    } catch (error: unknown) {
      if (attempt === this.#attempt) {
        this.#failStart(errorMessage(error));
      }
      return;
    }
    if (attempt !== this.#attempt || this.#phase !== "joining") {
      return;
    }
    const joined = await this.#waitForRoomState(attempt);
    if (
      !joined ||
      attempt !== this.#attempt ||
      this.#roomState === null ||
      this.#self === null
    ) {
      if (attempt === this.#attempt) {
        this.#failStart("No host answered. Check the room code and try again.");
      }
      return;
    }
    this.#phase = "joined";
    this.#role =
      this.#roomState.hostId === this.#self.userId ? "host" : "member";
    if (this.#role === "host") {
      this.#phase = "hosting";
    }
    this.#error = null;
    this.#startInterval();
    if (this.#role === "member") {
      this.#requestSync();
    }
    this.#syncFromState();
  }

  async leaveRoom(): Promise<void> {
    if (this.#role === "host") {
      const action = this.#actionHostLeft;
      if (action !== null) {
        await action.send(null).catch(ignoreRejection);
      }
    }
    await this.#cleanup({ notice: "You left the room." });
  }

  async endRoom(): Promise<void> {
    if (this.#role !== "host") {
      this.#setError("Only the host can end the room.");
      return;
    }
    const action = this.#actionEnded;
    if (action !== null) {
      await action.send(null).catch(ignoreRejection);
    }
    await this.#cleanup({ notice: "You ended the room." });
  }

  async dispose(): Promise<void> {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#attempt += 1;
    if (this.#role === "host") {
      const action = this.#actionHostLeft;
      if (action !== null) {
        await action.send(null).catch(ignoreRejection);
      }
    }
    await this.#cleanup({});
    try {
      await this.#deps.injectPage(renderTogetherTeardownScript());
    } catch {
      // The page may already be gone during shutdown.
    }
    try {
      this.#stateStoreUnsub();
    } catch {
      // Teardown is best effort.
    }
    for (const unsubscribe of this.#unsubs.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // Teardown is best effort.
      }
    }
  }

  /** Called by the component when the persisted nickname config changes. */
  updateNickname(nickname: string): void {
    if (this.#nickname === nickname) {
      return;
    }
    this.#nickname = nickname;
    void this.#publishMemberState();
  }

  // --- room setup/teardown ------------------------------------------------

  #nextAttempt(): number {
    this.#attempt += 1;
    return this.#attempt;
  }

  #resetMessages(): void {
    this.#notice = null;
    this.#error = null;
    this.#hostTelemetry = false;
  }

  #config(): TogetherConfig {
    return this.#deps.readConfig();
  }

  async #openRoom(code: string, attempt: number): Promise<void> {
    const config = this.#config();
    const room = this.#deps.joinPartyRoom(code, {
      appId: this.#appId,
      relayUrls: parseUrlList(config.relayUrls),
      turn: readTurnSettings(config),
    });
    this.#room = room;
    this.#roomCode = code;
    this.#phase = "joining";
    this.#role = "none";
    this.#roomState = null;
    this.#playbackState = null;
    this.#activeItem = null;
    this.#clock = null;
    this.#pending = null;
    this.#prompt = null;
    this.#revision = 0;
    this.#hostLostAt = null;
    this.#hostLeaving = false;
    this.#hostTelemetry = false;
    this.#rttMs = null;
    this.#lastPingAt = 0;
    this.#appliedSpeedVideoId = null;
    this.#localEndedAt = null;
    this.#suppressUntil = 0;
    this.#ignoreLocalTrackUntil = 0;
    this.#hostAutoSuppressUntil = 0;
    this.#lastLocal = snapshotLocal(this.#deps.stateStore.get(), nowMs());

    const stateRoom = room.makeState<RoomState | null>("lounge-room", null, {
      maxBytes: 65_536,
      validate: validateRoomState,
    });
    const statePlayback = room.makeState<PlaybackState | null>(
      "lounge-playback",
      null,
      {
        maxBytes: 4096,
        validate: validatePlaybackState,
      }
    );
    const stateMember = room.makeUserState<MemberState>(
      "lounge-member",
      { nickname: this.#nickname },
      {
        maxBytes: 128,
        validate: (next) => memberStateSchema.safeParse(next).success,
      }
    );
    this.#stateRoom = stateRoom;
    this.#statePlayback = statePlayback;
    this.#stateMember = stateMember;
    this.#actionTick = room.makeAction<Tick>("lounge-tick");
    this.#actionControl = room.makeAction<ControlRequest>("lounge-control");
    this.#actionSync = room.makeAction<null>("lounge-sync");
    this.#actionHostLeft = room.makeAction<null>("lounge-hostleft");
    this.#actionEnded = room.makeAction<null>("lounge-ended");

    this.#bindRoomEvents(room, stateRoom, statePlayback);
    const self = await room.getSelf();
    if (attempt !== this.#attempt) {
      return;
    }
    this.#self = self;
    try {
      await stateMember.set({ nickname: this.#nickname });
    } catch {
      // The member slot is presentational; a failure must not stop joining.
    }
  }

  #bindRoomEvents(
    room: PartyRoom,
    stateRoom: PartyState<RoomState | null>,
    statePlayback: PartyState<PlaybackState | null>
  ): void {
    this.#track(
      stateRoom.onChange(
        (value) => {
          this.#onRoomStateChange(value);
        },
        {
          replay: true,
        }
      )
    );
    this.#track(
      statePlayback.onChange(
        (value) => {
          this.#onPlaybackStateChange(value);
        },
        {
          replay: true,
        }
      )
    );
    this.#track(
      room.onUserJoin(
        (context) => {
          this.#onUserJoin(context.userId);
        },
        {
          replay: false,
        }
      )
    );
    this.#track(
      room.onUserLeave((context) => {
        this.#onUserLeave(context.userId);
      })
    );
    this.#track(
      room.onError((error) => {
        this.#onRoomError(error);
      })
    );
    const tickAction = this.#actionTick;
    if (tickAction !== null) {
      this.#track(
        tickAction.onMessage((data, context) => {
          this.#onTick(data, context.userId);
        })
      );
    }
    const controlAction = this.#actionControl;
    if (controlAction !== null) {
      this.#track(
        controlAction.onMessage((data, context) => {
          this.#onControlRequest(context.userId, data);
        })
      );
    }
    const syncAction = this.#actionSync;
    if (syncAction !== null) {
      this.#track(
        syncAction.onMessage((_data, context) => {
          if (this.#role === "host" && context.userId !== this.#self?.userId) {
            this.#sendTickTo(context.userId);
          }
        })
      );
    }
    const leftAction = this.#actionHostLeft;
    if (leftAction !== null) {
      this.#track(
        leftAction.onMessage((_data, context) => {
          if (
            this.#role === "member" &&
            context.userId === this.#roomState?.hostId
          ) {
            this.#hostLeaving = true;
            this.#hostGraceMs = HOST_LEAVE_GRACE_MS;
            this.#hostLostAt ??= nowMs();
            this.#hostTelemetry = true;
          }
        })
      );
    }
    const endedAction = this.#actionEnded;
    if (endedAction !== null) {
      this.#track(
        endedAction.onMessage((_data, context) => {
          if (
            context.userId === this.#roomState?.hostId &&
            this.#role !== "host"
          ) {
            void this.#cleanup({ notice: "The host ended the room." });
          }
        })
      );
    }
  }

  #track(unsubscribe: () => void): void {
    this.#unsubs.push(unsubscribe);
  }

  async #waitForRoomState(attempt: number): Promise<boolean> {
    if (this.#roomState !== null) {
      return true;
    }
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        clearInterval(poll);
        resolve(value);
      };
      const timer = setTimeout(() => {
        finish(this.#roomState !== null && attempt === this.#attempt);
      }, JOIN_TIMEOUT_MS);
      const poll = setInterval(() => {
        if (attempt !== this.#attempt) {
          finish(false);
          return;
        }
        if (this.#roomState !== null) {
          finish(true);
        }
      }, 100);
      this.#joinTimer = timer;
      this.#unsubs.push(() => {
        finish(false);
      });
    });
  }

  #startInterval(): void {
    if (this.#interval !== undefined) {
      return;
    }
    this.#interval = setInterval(() => {
      this.#onInterval();
    }, HEARTBEAT_MS);
  }

  #stopTimers(): void {
    if (this.#interval !== undefined) {
      clearInterval(this.#interval);
      this.#interval = undefined;
    }
    if (this.#joinTimer !== undefined) {
      clearTimeout(this.#joinTimer);
      this.#joinTimer = undefined;
    }
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    if (this.#restoreTimer !== undefined) {
      clearTimeout(this.#restoreTimer);
      this.#restoreTimer = undefined;
    }
  }

  async #cleanup(options: {
    readonly notice?: string;
    readonly error?: string;
  }): Promise<void> {
    this.#attempt += 1;
    this.#stopTimers();
    const room = this.#room;
    this.#room = null;
    for (const unsubscribe of this.#unsubs.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // Unsubscribers are idempotent; a throw here must not block teardown.
      }
    }
    this.#stateRoom = null;
    this.#statePlayback = null;
    this.#stateMember = null;
    this.#actionTick = null;
    this.#actionControl = null;
    this.#actionSync = null;
    this.#actionHostLeft = null;
    this.#actionEnded = null;
    this.#roomState = null;
    this.#playbackState = null;
    this.#activeItem = null;
    this.#clock = null;
    this.#self = null;
    this.#role = "none";
    this.#phase = "idle";
    this.#roomCode = null;
    this.#prompt = null;
    this.#promptPlayItemId = null;
    this.#promptPlayAt = null;
    this.#pending = null;
    this.#hostLostAt = null;
    this.#hostLeaving = false;
    this.#hostTelemetry = false;
    this.#rttMs = null;
    this.#revision = 0;
    this.#appliedSpeedVideoId = null;
    this.#localEndedAt = null;
    this.#suppressUntil = 0;
    this.#ignoreLocalTrackUntil = 0;
    this.#hostAutoSuppressUntil = 0;
    this.#error = options.error ?? null;
    this.#notice = options.notice ?? null;
    if (!this.#disposed) {
      try {
        await this.#deps.injectPage(renderTogetherPageScript());
      } catch {
        // Page hooks are optional on shutdown.
      }
    }
    if (room !== null) {
      try {
        await room.leave();
      } catch {
        // A dead transport cannot be left cleanly.
      }
    }
  }

  #failStart(message: string): void {
    void this.#cleanup({ error: message });
  }

  #setError(message: string): void {
    this.#error = trimNotice(message);
  }

  #setNotice(message: string): void {
    this.#notice = trimNotice(message);
  }

  // --- room state events --------------------------------------------------

  #onRoomStateChange(value: RoomState | null): void {
    if (value === null) {
      return;
    }
    const previous = this.#roomState;
    this.#roomState = value;
    if (this.#phase === "joining" && this.#self !== null) {
      return;
    }
    if (this.#role === "host") {
      if (value.hostId !== this.#self?.userId) {
        this.#demoteFromHost(value);
      }
      return;
    }
    if (this.#role === "member") {
      if (
        previous === null ||
        previous.hostId !== value.hostId ||
        previous.epoch !== value.epoch
      ) {
        this.#hostLostAt = null;
        this.#hostLeaving = false;
        this.#hostTelemetry = false;
        this.#hostGraceMs = HOST_GRACE_MS;
        this.#rttMs = null;
        this.#lastPingAt = 0;
        this.#requestSync();
        this.#syncFromState();
      }
      if (value.hostId === this.#self?.userId) {
        void this.#takeHost();
      }
    }
  }

  #onPlaybackStateChange(value: PlaybackState | null): void {
    if (value === null) {
      return;
    }
    this.#playbackState = value;
    if (this.#role === "host") {
      return;
    }
    if (this.#phase !== "joined" || this.#roomState === null) {
      return;
    }
    if (
      value.epoch !== this.#roomState.epoch ||
      value.hostId !== this.#roomState.hostId
    ) {
      return;
    }
    this.#adoptPlaybackSnapshot(value);
  }

  #onUserJoin(userId: string): void {
    if (this.#role === "member") {
      if (userId === this.#roomState?.hostId) {
        this.#hostLostAt = null;
        this.#hostLeaving = false;
        this.#hostTelemetry = false;
        this.#hostGraceMs = HOST_GRACE_MS;
        this.#requestSync();
      }
      return;
    }
    if (
      this.#role !== "host" ||
      this.#roomState === null ||
      this.#self === null
    ) {
      return;
    }
    if (userId === this.#self.userId) {
      return;
    }
    const { joinOrder } = this.#roomState;
    if (!joinOrder.includes(userId)) {
      const nextOrder = [...joinOrder, userId].slice(0, 64);
      void this.#setRoomState({ ...this.#roomState, joinOrder: nextOrder });
    }
    this.#sendTickTo(userId);
  }

  #onUserLeave(userId: string): void {
    if (this.#role === "member") {
      if (userId === this.#roomState?.hostId && this.#hostLostAt === null) {
        this.#hostLostAt = nowMs();
        this.#hostGraceMs = this.#hostLeaving
          ? HOST_LEAVE_GRACE_MS
          : HOST_GRACE_MS;
        this.#hostTelemetry = true;
      }
      return;
    }
    if (this.#role !== "host" || this.#roomState === null) {
      return;
    }
    if (userId === this.#roomState.hostId) {
      return;
    }
    if (this.#roomState.joinOrder.includes(userId)) {
      void this.#setRoomState({
        ...this.#roomState,
        joinOrder: this.#roomState.joinOrder.filter((id) => id !== userId),
      });
    }
  }

  #onRoomError(error: {
    readonly code: string;
    readonly message: string;
  }): void {
    if (this.#phase === "idle" || this.#phase === "joining") {
      this.#setError(error.message);
    } else {
      this.#setNotice(`Connection note (${error.code}): ${error.message}`);
    }
  }

  #onTick(data: Tick, senderId: string): void {
    if (this.#role !== "member" || this.#roomState === null) {
      return;
    }
    if (senderId !== this.#roomState.hostId) {
      return;
    }
    const parsed = tickSchema.safeParse(data);
    if (!parsed.success) {
      return;
    }
    const tick = parsed.data;
    if (tick.epoch !== this.#roomState.epoch) {
      return;
    }
    if (tick.item === null) {
      this.#activeItem = null;
      this.#clock = null;
      return;
    }
    const previousId = this.#activeItem?.id ?? null;
    this.#activeItem = tick.item;
    this.#clock = {
      item: tick.item,
      paused: tick.paused,
      position: tick.position,
      receivedAt: nowMs(),
    };
    if (previousId !== tick.item.id) {
      this.#prompt = null;
      this.#promptPlayItemId = null;
      this.#promptPlayAt = null;
    }
    this.#syncGuestToDesired();
  }

  #onControlRequest(senderId: string, data: ControlRequest): void {
    if (
      this.#role !== "host" ||
      this.#roomState === null ||
      this.#self === null
    ) {
      return;
    }
    if (senderId === this.#self.userId) {
      return;
    }
    const parsed = controlRequestSchema.safeParse(data);
    if (!parsed.success) {
      return;
    }
    const request = parsed.data;
    const { mode } = this.#roomState;
    const allowed =
      mode === "open" || (mode === "host-dj" && request.type === "queue-add");
    if (!allowed) {
      return;
    }
    this.#handleHostRequest(request).catch((error: unknown) => {
      this.#setNotice(`Request failed: ${errorMessage(error)}`);
    });
  }

  // --- host-side actions --------------------------------------------------

  async #setMode(mode: RoomMode): Promise<void> {
    if (this.#role !== "host" || this.#roomState === null) {
      throw new Error("Only the host can change the room mode.");
    }
    await this.#setRoomState({ ...this.#roomState, mode });
  }

  async #setRoomState(next: RoomState): Promise<void> {
    if (this.#role !== "host" || this.#stateRoom === null) {
      return;
    }
    const parsed = roomStateSchema.safeParse(next);
    if (!parsed.success) {
      this.#setError("Invalid room state.");
      return;
    }
    this.#roomState = parsed.data;
    try {
      await this.#stateRoom.set(parsed.data);
    } catch (error: unknown) {
      this.#setError(`Could not update the room: ${errorMessage(error)}`);
    }
  }

  async #setPlaybackState(next: PlaybackState): Promise<void> {
    if (this.#role !== "host" || this.#statePlayback === null) {
      return;
    }
    const parsed = playbackStateSchema.safeParse(next);
    if (!parsed.success) {
      return;
    }
    this.#playbackState = parsed.data;
    this.#activeItem = parsed.data.item;
    try {
      await this.#statePlayback.set(parsed.data);
    } catch (error: unknown) {
      this.#setError(`Could not update playback: ${errorMessage(error)}`);
    }
  }

  async #updateQueue(queue: readonly QueueItem[]): Promise<void> {
    if (this.#role !== "host" || this.#roomState === null) {
      return;
    }
    await this.#setRoomState({ ...this.#roomState, queue: [...queue] });
  }

  #makePlaybackState(
    item: QueueItem | null,
    paused: boolean,
    position: number
  ): PlaybackState | null {
    if (this.#roomState === null || this.#self === null) {
      return null;
    }
    return {
      epoch: this.#roomState.epoch,
      hostId: this.#self.userId,
      item,
      paused,
      position: Math.max(0, Number.isFinite(position) ? position : 0),
      revision: this.#revision,
      updatedAt: nowMs(),
      version: 1,
    };
  }

  async #publishFromLocal(
    state: LoungeState,
    forceItem?: QueueItem
  ): Promise<void> {
    if (this.#role !== "host" || this.#roomState === null) {
      return;
    }
    let item = forceItem ?? this.#activeItem;
    if (item === null && state.track !== null) {
      item = queueItemFromTrack(state.track, this.#deps.makeId());
    }
    if (item !== null && state.track?.videoId !== item.videoId) {
      // The page is still loading or between tracks; keep the current target.
      item = this.#activeItem;
    }
    this.#revision += 1;
    this.#activeItem = item;
    const next = this.#makePlaybackState(
      item,
      state.playback.paused,
      state.playback.currentTime
    );
    if (next !== null) {
      await this.#setPlaybackState(next);
      this.#sendTick();
    }
  }

  #startHostItem(
    item: QueueItem,
    startPosition: number,
    shouldPlay: boolean
  ): void {
    if (this.#role !== "host" || this.#roomState === null) {
      return;
    }
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    this.#pending = {
      fromHost: true,
      item,
      retries: 0,
      shouldPlay,
      startPosition,
      startedAt: nowMs(),
    };
    this.#activeItem = item;
    this.#prompt = null;
    this.#notice = null;
    this.#revision += 1;
    const loading = this.#makePlaybackState(item, true, startPosition);
    if (loading !== null) {
      void this.#setPlaybackState(loading);
    }
    this.#sendTick();
    void this.#deps
      .injectPage(renderTogetherPageScript(item.videoId))
      .catch(ignoreRejection);
    this.#pendingTimer = setTimeout(() => {
      this.#pendingTimer = undefined;
      if (this.#pending?.item.id !== item.id || this.#role !== "host") {
        return;
      }
      this.#pending = null;
      this.#setNotice(
        `Could not load "${item.title || item.videoId}" on this device.`
      );
      const local = this.#deps.stateStore.get();
      void this.#publishFromLocal(local, item);
    }, NAVIGATION_TIMEOUT_MS);
    const current = this.#deps.stateStore.get();
    if (current.track?.videoId === item.videoId) {
      this.#matchHostPending(current);
    }
  }

  #matchHostPending(state: LoungeState): void {
    const pending = this.#pending;
    if (
      pending === null ||
      this.#role !== "host" ||
      state.track?.videoId !== pending.item.videoId
    ) {
      return;
    }
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    this.#pending = null;
    this.#activeItem = pending.item;
    this.#suppressUntil = nowMs() + APPLY_SETTLE_MS + 800;
    if (this.#appliedSpeedVideoId !== pending.item.videoId) {
      this.#appliedSpeedVideoId = pending.item.videoId;
      this.#deps.playback.setSpeed(1);
    }
    if (pending.startPosition > 0.25) {
      this.#deps.playback.seek(pending.startPosition);
    }
    this.#deps.transport.send(pending.shouldPlay ? "play" : "pause");
    void this.#deps
      .injectPage(renderTogetherPageScript())
      .catch(ignoreRejection);
    this.#lastLocal = snapshotLocal(state, nowMs());
    this.#pendingTimer = setTimeout(() => {
      this.#pendingTimer = undefined;
      this.#finalizeHostStart(pending);
    }, START_SETTLE_MS);
  }

  #finalizeHostStart(pending: PendingNavigation): void {
    if (this.#role !== "host") {
      return;
    }
    const state = this.#deps.stateStore.get();
    if (state.track?.videoId !== pending.item.videoId) {
      return;
    }
    if (pending.shouldPlay && state.playback.paused && pending.retries < 2) {
      pending.retries += 1;
      this.#deps.transport.send("play");
      this.#pendingTimer = setTimeout(() => {
        this.#pendingTimer = undefined;
        this.#finalizeHostStart(pending);
      }, START_SETTLE_MS);
      return;
    }
    this.#revision += 1;
    this.#activeItem = pending.item;
    this.#lastLocal = snapshotLocal(state, nowMs());
    this.#suppressUntil = nowMs() + 300;
    const next = this.#makePlaybackState(
      pending.item,
      state.playback.paused,
      state.playback.currentTime
    );
    if (next !== null) {
      void this.#setPlaybackState(next);
    }
    this.#sendTick();
  }

  #advanceHostQueue(fromEnded: boolean): void {
    if (this.#role !== "host" || this.#roomState === null) {
      return;
    }
    const { item, queue } = takeFirstQueueItem(this.#roomState.queue);
    if (item === null) {
      if (fromEnded) {
        this.#deps.transport.send("pause");
        this.#hostAutoSuppressUntil = nowMs() + ENDED_IGNORE_MS + 2000;
        this.#revision += 1;
        const local = this.#deps.stateStore.get();
        const paused = this.#makePlaybackState(
          this.#activeItem,
          true,
          local.playback.currentTime
        );
        if (paused !== null) {
          void this.#setPlaybackState(paused);
        }
        this.#sendTick();
      } else {
        this.#setNotice("The queue is empty.");
      }
      return;
    }
    void this.#updateQueue(queue);
    this.#startHostItem(item, 0, true);
  }

  #playHostQueueItem(id: string): void {
    if (this.#role !== "host" || this.#roomState === null) {
      return;
    }
    const { item, queue } = takeQueueItem(this.#roomState.queue, id);
    if (item === null) {
      return;
    }
    void this.#updateQueue(queue);
    this.#startHostItem(item, 0, true);
  }

  async #handleHostRequest(request: ControlRequest): Promise<void> {
    if (this.#role !== "host" || this.#roomState === null) {
      return;
    }
    switch (request.type) {
      case "queue-add": {
        const queue = appendQueueItems(
          this.#roomState.queue,
          request.items,
          this.#deps.makeId
        );
        await this.#updateQueue(queue);
        return;
      }
      case "queue-remove": {
        await this.#updateQueue(
          removeQueueItem(this.#roomState.queue, request.id)
        );
        return;
      }
      case "queue-move": {
        await this.#updateQueue(
          moveQueueItem(this.#roomState.queue, request.id, request.toIndex)
        );
        return;
      }
      case "queue-clear": {
        await this.#updateQueue([]);
        return;
      }
      case "queue-play": {
        this.#playHostQueueItem(request.id);
        return;
      }
      case "play-now": {
        const item = sanitizeQueueItem(
          { ...request.item, id: this.#deps.makeId() },
          this.#deps.makeId()
        );
        if (item === null) {
          return;
        }
        const queue = removeFirstByVideoId(this.#roomState.queue, item.videoId);
        if (queue.length !== this.#roomState.queue.length) {
          await this.#updateQueue(queue);
        }
        this.#startHostItem(item, 0, true);
        return;
      }
      case "play":
      case "pause": {
        this.#deps.transport.send(request.type);
        return;
      }
      case "seek": {
        this.#deps.playback.seek(request.position);
        return;
      }
      case "advance": {
        this.#advanceHostQueue(false);
        break;
      }
      default: {
        break;
      }
    }
  }

  #togglePlayback(): void {
    if (this.#role === "host") {
      const { paused } = this.#deps.stateStore.get().playback;
      this.#deps.transport.send(paused ? "play" : "pause");
      return;
    }
    if (this.#role === "member" && this.#roomState?.mode === "open") {
      const { paused } = this.#deps.stateStore.get().playback;
      this.#sendControl({ type: paused ? "play" : "pause" });
      this.#suppressUntil = nowMs() + APPLY_SETTLE_MS;
      return;
    }
    this.#controlRefused();
  }

  #requestAdvance(): void {
    if (this.#role === "host") {
      this.#advanceHostQueue(false);
      return;
    }
    if (this.#role === "member" && this.#roomState?.mode === "open") {
      this.#sendControl({ type: "advance" });
      return;
    }
    this.#controlRefused();
  }

  #requestQueuePlay(id: string): void {
    if (this.#role === "host") {
      this.#playHostQueueItem(id);
      return;
    }
    if (this.#role === "member" && this.#roomState?.mode === "open") {
      this.#sendControl({ id, type: "queue-play" });
      return;
    }
    this.#controlRefused();
  }

  #requestQueueRemove(id: string): void {
    if (this.#role === "host") {
      void this.#updateQueue(removeQueueItem(this.#roomState?.queue ?? [], id));
      return;
    }
    if (this.#role === "member" && this.#roomState?.mode === "open") {
      this.#sendControl({ id, type: "queue-remove" });
      return;
    }
    this.#controlRefused();
  }

  #requestQueueMove(id: string, delta: number): void {
    if (this.#role === "host" && this.#roomState !== null) {
      const index = this.#roomState.queue.findIndex((item) => item.id === id);
      if (index === -1) {
        return;
      }
      void this.#updateQueue(
        moveQueueItem(this.#roomState.queue, id, index + delta)
      );
      return;
    }
    if (this.#role === "member" && this.#roomState?.mode === "open") {
      const index = this.#roomState.queue.findIndex((item) => item.id === id);
      if (index === -1) {
        return;
      }
      this.#sendControl({
        id,
        toIndex: Math.min(
          this.#roomState.queue.length - 1,
          Math.max(0, index + delta)
        ),
        type: "queue-move",
      });
      return;
    }
    this.#controlRefused();
  }

  #requestQueueClear(): void {
    if (this.#role === "host") {
      void this.#updateQueue([]);
      return;
    }
    if (this.#role === "member" && this.#roomState?.mode === "open") {
      this.#sendControl({ type: "queue-clear" });
      return;
    }
    this.#controlRefused();
  }

  #controlRefused(): void {
    if (this.#role === "none") {
      return;
    }
    this.#setNotice("Host controls playback / the queue in this mode.");
    this.#deps.notifyPrompt();
  }

  async #importPlaylist(url: string): Promise<PlaylistImportResult> {
    const canAdd =
      this.#role === "host" ||
      (this.#role === "member" &&
        (this.#roomState?.mode === "open" ||
          this.#roomState?.mode === "host-dj"));
    if (!canAdd) {
      return { error: "The host controls the queue in this mode.", ok: false };
    }
    const playlistId = parsePlaylistId(url);
    if (playlistId === undefined) {
      return {
        error: "Enter a YouTube playlist URL or playlist id.",
        ok: false,
      };
    }
    let entries;
    try {
      entries = await fetchPlaylistEntries(
        playlistId,
        this.#deps.getCookieString
      );
    } catch (error: unknown) {
      return {
        error: `Could not read the playlist: ${errorMessage(error)}`,
        ok: false,
      };
    }
    if (entries.length === 0) {
      return { error: "That playlist has no playable items.", ok: false };
    }
    const items: QueueItem[] = [];
    for (const entry of entries) {
      if (items.length >= MAX_QUEUE_ITEMS) {
        break;
      }
      const item = sanitizeQueueItem(
        {
          author: entry.author,
          durationSeconds: entry.durationSeconds,
          id: this.#deps.makeId(),
          title: entry.title.slice(0, MAX_TITLE_LENGTH) || "Untitled",
          videoId: entry.videoId,
        },
        this.#deps.makeId()
      );
      if (item !== null) {
        items.push({
          ...item,
          author: item.author.slice(0, MAX_AUTHOR_LENGTH),
        });
      }
    }
    if (items.length === 0) {
      return { error: "The playlist had no playable videos.", ok: false };
    }
    if (this.#role === "host") {
      if (this.#roomState === null) {
        return { error: "The room is not ready.", ok: false };
      }
      const before = this.#roomState.queue.length;
      const queue = appendQueueItems(
        this.#roomState.queue,
        items,
        this.#deps.makeId
      );
      await this.#updateQueue(queue);
      return { added: queue.length - before, ok: true };
    }
    for (let index = 0; index < items.length; index += 40) {
      this.#sendControl({
        items: items.slice(index, index + 40),
        type: "queue-add",
      });
    }
    return { added: items.length, ok: true };
  }

  // --- local playback observation ----------------------------------------

  #onLocalState(state: LoungeState): void {
    if (this.#disposed || this.#role === "none") {
      return;
    }
    const now = nowMs();
    const previous = this.#lastLocal;
    const current = snapshotLocal(state, now);
    this.#lastLocal = current;
    if (this.#role === "host") {
      this.#onHostLocalState(state, previous, current, now);
      return;
    }
    this.#onMemberLocalState(state, previous, current, now);
  }

  #onHostLocalState(
    state: LoungeState,
    previous: LocalSnapshot,
    current: LocalSnapshot,
    now: number
  ): void {
    const pending = this.#pending;
    if (pending !== null) {
      if (current.videoId === pending.item.videoId) {
        this.#matchHostPending(state);
      }
      return;
    }
    if (now < this.#suppressUntil) {
      return;
    }
    if (state.track === null) {
      return;
    }
    if (
      now < this.#hostAutoSuppressUntil &&
      current.videoId !== this.#activeItem?.videoId
    ) {
      this.#deps.transport.send("pause");
      return;
    }
    const trackChanged = current.videoId !== previous.videoId;
    if (trackChanged) {
      if (now < this.#hostAutoSuppressUntil) {
        this.#deps.transport.send("pause");
        return;
      }
      const item = queueItemFromTrack(state.track, this.#deps.makeId());
      if (this.#roomState !== null) {
        const nextQueue = removeFirstByVideoId(
          this.#roomState.queue,
          item.videoId
        );
        if (nextQueue.length !== this.#roomState.queue.length) {
          void this.#updateQueue(nextQueue);
        }
      }
      this.#activeItem = item;
      this.#appliedSpeedVideoId = item.videoId;
      this.#deps.playback.setSpeed(1);
      void this.#publishFromLocal(state, item);
      return;
    }
    if (this.#activeItem === null) {
      return;
    }
    if (current.videoId !== this.#activeItem.videoId) {
      return;
    }
    const pausedChanged = current.paused !== previous.paused;
    const seekJump = isSeekJump(
      current.currentTime,
      previous.currentTime,
      now - previous.at
    );
    if (pausedChanged || seekJump) {
      void this.#publishFromLocal(state);
    }
  }

  #onMemberLocalState(
    state: LoungeState,
    previous: LocalSnapshot,
    current: LocalSnapshot,
    now: number
  ): void {
    const pending = this.#pending;
    if (pending !== null) {
      if (current.videoId === pending.item.videoId) {
        this.#finishGuestNavigation(state);
      }
      return;
    }
    if (this.#phase !== "joined") {
      return;
    }
    const desired = this.#desiredClock();
    if (this.#promptPlayItemId !== null) {
      if (now - (this.#promptPlayAt ?? 0) > PROMPT_PLAY_TIMEOUT_MS) {
        this.#promptPlayItemId = null;
        this.#promptPlayAt = null;
        this.#setNotice("The host did not switch to that item.");
        this.#restoreGuestToDesired();
      } else if (current.videoId === this.#promptPlayItemId) {
        return;
      }
    }
    if (this.#prompt !== null) {
      if (
        current.videoId !== null &&
        current.videoId !== (desired?.item.videoId ?? null) &&
        current.videoId !== this.#prompt.item.videoId
      ) {
        const { track } = state;
        if (track !== null) {
          const replacement = queueItemFromTrack(track, this.#deps.makeId());
          this.#prompt = { ...this.#prompt, item: replacement };
          this.#deps.transport.send("pause");
        }
      }
      return;
    }
    if (now < this.#ignoreLocalTrackUntil) {
      return;
    }
    if (now < this.#suppressUntil) {
      return;
    }
    if (desired === null) {
      if (current.videoId === null || current.videoId === previous.videoId) {
        return;
      }
      this.#handleGuestSelection(state);
      return;
    }
    if (current.videoId !== desired.item.videoId) {
      if (current.videoId === null) {
        return;
      }
      if (
        this.#localEndedAt !== null &&
        now - this.#localEndedAt < ENDED_IGNORE_MS
      ) {
        this.#deps.transport.send("pause");
        this.#ignoreLocalTrackUntil = now + ENDED_IGNORE_MS;
        this.#scheduleEndedRestore(desired.item.id);
        return;
      }
      this.#handleGuestSelection(state);
      return;
    }
    if (current.videoId !== previous.videoId) {
      // The desired item just loaded from navigation.
      this.#applyDesiredPlayback(desired, true);
      return;
    }
    const pausedMismatch = current.paused !== desired.paused;
    const seekJump = isSeekJump(
      current.currentTime,
      previous.currentTime,
      now - previous.at
    );
    if (pausedMismatch || seekJump) {
      if (this.#roomState?.mode === "open") {
        this.#suppressUntil = now + APPLY_SETTLE_MS;
        this.#sendControl(
          pausedMismatch
            ? { type: current.paused ? "pause" : "play" }
            : { position: current.currentTime, type: "seek" }
        );
      } else {
        this.#setNotice("Host controls playback.");
        this.#deps.notifyPrompt();
        this.#applyDesiredPlayback(desired, true);
      }
      return;
    }
    if (!desired.paused) {
      const clock: TickClock = {
        paused: desired.paused,
        position: desired.position,
        receivedAt: desired.receivedAt,
      };
      if (
        needsDriftCorrection(
          current.currentTime,
          clock,
          now,
          (this.#rttMs ?? 0) / 2
        )
      ) {
        this.#applyDesiredPlayback(desired, true);
      }
    }
  }

  #handleGuestSelection(state: LoungeState): void {
    const { track } = state;
    if (track === null) {
      return;
    }
    this.#suppressUntil = nowMs() + 300;
    this.#deps.transport.send("pause");
    const item = queueItemFromTrack(track, this.#deps.makeId());
    const mode = this.#roomState?.mode ?? "open";
    if (mode === "host-only") {
      this.#setNotice("Host controls playback.");
      this.#deps.notifyPrompt();
      this.#restoreGuestToDesired();
      return;
    }
    this.#prompt = {
      item,
      kind: mode === "open" ? "play-or-queue" : "queue-only",
    };
    this.#deps.notifyPrompt();
  }

  #resolvePrompt(choice: "cancel" | "play" | "queue"): void {
    const prompt = this.#prompt;
    if (prompt === null) {
      return;
    }
    if (choice === "cancel") {
      this.#prompt = null;
      this.#restoreGuestToDesired();
      return;
    }
    if (choice === "queue") {
      this.#prompt = null;
      this.#sendControl({ items: [prompt.item], type: "queue-add" });
      this.#restoreGuestToDesired();
      return;
    }
    if (prompt.kind !== "play-or-queue") {
      return;
    }
    this.#prompt = null;
    this.#promptPlayItemId = prompt.item.videoId;
    this.#promptPlayAt = nowMs();
    this.#sendControl({ item: prompt.item, type: "play-now" });
  }

  #restoreGuestToDesired(): void {
    if (this.#role !== "member") {
      return;
    }
    this.#pending = null;
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    this.#localEndedAt = null;
    this.#ignoreLocalTrackUntil = 0;
    this.#syncGuestToDesired();
  }

  #scheduleEndedRestore(itemId: string): void {
    if (this.#restoreTimer !== undefined) {
      clearTimeout(this.#restoreTimer);
    }
    this.#restoreTimer = setTimeout(() => {
      this.#restoreTimer = undefined;
      if (this.#role !== "member") {
        return;
      }
      const desired = this.#desiredClock();
      if (desired !== null && desired.item.id === itemId) {
        const local = this.#deps.stateStore.get();
        if (local.track?.videoId === itemId) {
          this.#applyDesiredPlayback(desired, true);
        } else {
          this.#pending = null;
          this.#navigateGuestToItem(desired.item);
        }
      }
    }, ENDED_RESTORE_DELAY_MS);
  }

  #onPageEnded(): void {
    if (this.#role === "host") {
      if (this.#pending !== null) {
        return;
      }
      this.#advanceHostQueue(true);
      return;
    }
    if (this.#role !== "member" || this.#phase !== "joined") {
      return;
    }
    this.#localEndedAt = nowMs();
    this.#deps.transport.send("pause");
    const desired = this.#desiredClock();
    if (desired !== null) {
      this.#scheduleEndedRestore(desired.item.id);
    }
  }

  // --- guest sync ---------------------------------------------------------

  #desiredClock(): (TickClock & { readonly item: QueueItem }) | null {
    if (this.#clock !== null) {
      return this.#clock;
    }
    const playback = this.#playbackState;
    if (playback !== null && playback.item !== null) {
      const clock = {
        item: playback.item,
        paused: playback.paused,
        position: playback.position,
        receivedAt: nowMs(),
      };
      this.#clock = clock;
      this.#activeItem = playback.item;
      return clock;
    }
    return null;
  }

  #syncFromState(): void {
    const playback = this.#playbackState;
    if (playback !== null) {
      this.#adoptPlaybackSnapshot(playback);
    }
  }

  #adoptPlaybackSnapshot(playback: PlaybackState): void {
    if (playback.item === null) {
      this.#activeItem = null;
      this.#clock = null;
      return;
    }
    const previousId = this.#activeItem?.id ?? null;
    this.#activeItem = playback.item;
    this.#clock = {
      item: playback.item,
      paused: playback.paused,
      position: playback.position,
      receivedAt: nowMs(),
    };
    if (previousId !== playback.item.id) {
      this.#prompt = null;
      this.#promptPlayItemId = null;
      this.#promptPlayAt = null;
    }
    this.#syncGuestToDesired();
  }

  #syncGuestToDesired(): void {
    if (this.#role !== "member" || this.#phase !== "joined") {
      return;
    }
    if (this.#prompt !== null || this.#promptPlayItemId !== null) {
      return;
    }
    const clock = this.#desiredClock();
    if (clock === null) {
      return;
    }
    const state = this.#deps.stateStore.get();
    if (state.track?.videoId !== clock.item.videoId) {
      if (
        this.#pending !== null &&
        this.#pending.item.id === clock.item.id &&
        this.#pending.fromHost
      ) {
        return;
      }
      this.#navigateGuestToItem(clock.item);
      return;
    }
    this.#applyDesiredPlayback(clock, false);
  }

  #navigateGuestToItem(item: QueueItem): void {
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    this.#pending = {
      fromHost: true,
      item,
      retries: 0,
      shouldPlay: true,
      startPosition: 0,
      startedAt: nowMs(),
    };
    this.#activeItem = item;
    this.#localEndedAt = null;
    void this.#deps
      .injectPage(renderTogetherPageScript(item.videoId))
      .catch(ignoreRejection);
    this.#pendingTimer = setTimeout(() => {
      this.#pendingTimer = undefined;
      if (this.#pending?.item.id !== item.id) {
        return;
      }
      this.#pending = null;
      this.#setNotice(
        `Could not load "${item.title || item.videoId}" on this device. It may be unavailable in your region or account.`
      );
    }, NAVIGATION_TIMEOUT_MS);
  }

  #finishGuestNavigation(state: LoungeState): void {
    if (this.#pending === null) {
      return;
    }
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    this.#pending = null;
    this.#localEndedAt = null;
    this.#ignoreLocalTrackUntil = 0;
    this.#lastLocal = snapshotLocal(state, nowMs());
    void this.#deps
      .injectPage(renderTogetherPageScript())
      .catch(ignoreRejection);
    const clock = this.#desiredClock();
    if (clock !== null && clock.item.videoId === state.track?.videoId) {
      this.#applyDesiredPlayback(clock, true);
    }
  }

  #applyDesiredPlayback(
    clock: TickClock & { readonly item: QueueItem },
    force: boolean
  ): void {
    if (this.#role !== "member") {
      return;
    }
    const state = this.#deps.stateStore.get();
    if (state.track?.videoId !== clock.item.videoId) {
      return;
    }
    const now = nowMs();
    if (!force && now < this.#suppressUntil) {
      return;
    }
    const latencyMs = (this.#rttMs ?? 0) / 2;
    const expected = expectedPosition(clock, now, latencyMs);
    const local = state.playback;
    if (this.#appliedSpeedVideoId !== clock.item.videoId) {
      this.#appliedSpeedVideoId = clock.item.videoId;
      this.#deps.playback.setSpeed(1);
    }
    const needsPauseToggle = local.paused !== clock.paused;
    const targetPosition = clock.paused ? clock.position : expected;
    const threshold = clock.paused ? 0.3 : 0.8;
    const needsSeek =
      Math.abs(local.currentTime - targetPosition) > threshold &&
      !(local.duration === 0 && targetPosition === 0);
    if (!needsPauseToggle && !needsSeek) {
      return;
    }
    this.#suppressUntil = now + (force ? APPLY_SETTLE_MS : 350);
    if (needsPauseToggle) {
      this.#deps.transport.send(clock.paused ? "pause" : "play");
    }
    if (needsSeek) {
      this.#deps.playback.seek(targetPosition);
    }
  }

  #requestSync(): void {
    const action = this.#actionSync;
    const hostId = this.#roomState?.hostId;
    if (
      action === null ||
      hostId === undefined ||
      hostId === this.#self?.userId
    ) {
      return;
    }
    void action.send(null, { target: hostId }).catch(ignoreRejection);
  }

  #sendControl(request: ControlRequest): void {
    const action = this.#actionControl;
    const hostId = this.#roomState?.hostId;
    if (action === null || hostId === undefined) {
      return;
    }
    void action.send(request, { target: hostId }).catch(ignoreRejection);
  }

  #sendTickTo(userId: string): void {
    const action = this.#actionTick;
    if (action === null) {
      return;
    }
    const tick = this.#buildHostTick();
    if (tick === null) {
      return;
    }
    void action.send(tick, { target: userId }).catch(ignoreRejection);
  }

  #sendTick(): void {
    const action = this.#actionTick;
    if (action === null) {
      return;
    }
    const tick = this.#buildHostTick();
    if (tick === null) {
      return;
    }
    void action.send(tick).catch(ignoreRejection);
  }

  #buildHostTick(): Tick | null {
    if (this.#role !== "host" || this.#roomState === null) {
      return null;
    }
    const local = this.#deps.stateStore.get();
    const item = this.#activeItem;
    let paused = true;
    let position = 0;
    if (item !== null && local.track?.videoId === item.videoId) {
      ({ paused, currentTime: position } = local.playback);
    } else if (this.#playbackState !== null) {
      ({ paused, position } = this.#playbackState);
    }
    return {
      epoch: this.#roomState.epoch,
      item,
      paused,
      position,
      revision: this.#revision,
      sentAt: nowMs(),
    };
  }

  // --- periodic work / host handoff --------------------------------------

  #connectedUsers(): string[] {
    const room = this.#room;
    if (room === null) {
      return [];
    }
    const users = [...room.getUsers()];
    if (this.#self !== null && !users.includes(this.#self.userId)) {
      users.push(this.#self.userId);
    }
    return users;
  }

  #onInterval(): void {
    if (this.#disposed) {
      return;
    }
    const now = nowMs();
    if (this.#role === "host") {
      this.#sendTick();
      return;
    }
    if (this.#role !== "member" || this.#roomState === null) {
      return;
    }
    const connected = this.#connectedUsers();
    const { hostId } = this.#roomState;
    if (hostId === this.#self?.userId) {
      void this.#takeHost();
      return;
    }
    if (connected.includes(hostId)) {
      if (this.#hostLostAt !== null && !this.#hostLeaving) {
        this.#hostLostAt = null;
        this.#hostTelemetry = false;
        this.#hostGraceMs = HOST_GRACE_MS;
        this.#requestSync();
      }
    } else {
      this.#hostLostAt ??= now;
      this.#hostGraceMs = this.#hostLeaving
        ? HOST_LEAVE_GRACE_MS
        : HOST_GRACE_MS;
      this.#hostTelemetry = true;
      this.#prompt = null;
    }
    if (this.#hostLostAt !== null) {
      this.#hostTelemetry = true;
      if (now - this.#hostLostAt >= this.#hostGraceMs) {
        const successor = this.#successorId(connected);
        if (successor === this.#self?.userId) {
          void this.#takeHost();
        }
      }
    }
    // Guest drift correction and RTT ping.
    const clock = this.#desiredClock();
    if (clock !== null) {
      const state = this.#deps.stateStore.get();
      if (state.track?.videoId === clock.item.videoId) {
        if (!clock.paused && now < this.#suppressUntil) {
          // Wait for an in-flight apply to settle.
        } else {
          const latencyMs = (this.#rttMs ?? 0) / 2;
          if (
            needsDriftCorrection(
              state.playback.currentTime,
              clock,
              now,
              latencyMs
            )
          ) {
            this.#applyDesiredPlayback(clock, false);
          }
        }
      } else if (
        this.#pending === null &&
        now - (this.#clock?.receivedAt ?? 0) > 1500
      ) {
        this.#syncGuestToDesired();
      }
    }
    if (
      !this.#pingInFlight &&
      now - this.#lastPingAt >= PING_INTERVAL_MS &&
      connected.includes(hostId)
    ) {
      this.#lastPingAt = now;
      this.#pingInFlight = true;
      void this.#room
        ?.ping(hostId)
        .then((rtt) => {
          if (this.#role === "member") {
            this.#rttMs = rtt;
          }
          return null;
        })
        .catch(ignoreRejection)
        .finally(() => {
          this.#pingInFlight = false;
        });
    }
  }

  #successorId(connected: readonly string[]): string | null {
    const connectedSet = new Set(connected);
    const hostId = this.#roomState?.hostId ?? null;
    const order = this.#roomState?.joinOrder ?? [];
    for (const id of order) {
      if (id !== hostId && connectedSet.has(id)) {
        return id;
      }
    }
    const fallback = [...connectedSet]
      .filter((id) => id !== hostId)
      .toSorted((left, right) => left.localeCompare(right));
    return fallback[0] ?? null;
  }

  async #takeHost(): Promise<void> {
    if (
      this.#disposed ||
      this.#role !== "member" ||
      this.#roomState === null ||
      this.#self === null
    ) {
      return;
    }
    const selfId = this.#self.userId;
    const connected = new Set(this.#connectedUsers());
    const previous = this.#roomState;
    if (previous.hostId === selfId) {
      return;
    }
    const joinOrder = previous.joinOrder.filter(
      (id) => connected.has(id) || id === selfId
    );
    if (!joinOrder.includes(selfId)) {
      joinOrder.push(selfId);
    }
    const newRoom: RoomState = {
      ...previous,
      epoch: previous.epoch + 1,
      hostId: selfId,
      joinOrder: joinOrder.slice(0, 64),
    };
    const local = this.#deps.stateStore.get();
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    this.#pending = null;
    this.#prompt = null;
    this.#promptPlayItemId = null;
    this.#promptPlayAt = null;
    this.#role = "host";
    this.#phase = "hosting";
    this.#roomState = newRoom;
    this.#hostLostAt = null;
    this.#hostLeaving = false;
    this.#hostTelemetry = false;
    this.#hostGraceMs = HOST_GRACE_MS;
    this.#rttMs = null;
    this.#clock = null;
    let item = this.#activeItem;
    if (
      local.track !== null &&
      (item === null || item.videoId !== local.track.videoId)
    ) {
      item = queueItemFromTrack(local.track, this.#deps.makeId());
    }
    this.#activeItem = item;
    this.#revision =
      Math.max(this.#revision, this.#playbackState?.revision ?? 0) + 1;
    const newPlayback: PlaybackState = {
      epoch: newRoom.epoch,
      hostId: selfId,
      item,
      paused: local.playback.paused,
      position: local.playback.currentTime,
      revision: this.#revision,
      updatedAt: nowMs(),
      version: 1,
    };
    this.#lastLocal = snapshotLocal(local, nowMs());
    this.#suppressUntil = nowMs() + 400;
    this.#setNotice("You are now the host.");
    try {
      await this.#stateRoom?.set(newRoom);
      await this.#statePlayback?.set(newPlayback);
    } catch (error: unknown) {
      this.#setError(`Could not take over the room: ${errorMessage(error)}`);
    }
    this.#sendTick();
  }

  #demoteFromHost(value: RoomState): void {
    if (this.#role !== "host") {
      return;
    }
    if (this.#pendingTimer !== undefined) {
      clearTimeout(this.#pendingTimer);
      this.#pendingTimer = undefined;
    }
    this.#role = "member";
    this.#phase = "joined";
    this.#pending = null;
    this.#prompt = null;
    this.#promptPlayItemId = null;
    this.#promptPlayAt = null;
    this.#hostLostAt = null;
    this.#hostTelemetry = false;
    this.#roomState = value;
    this.#clock = null;
    this.#rttMs = null;
    this.#lastPingAt = 0;
    this.#setNotice("The host changed.");
    this.#requestSync();
    this.#syncFromState();
  }

  async #publishMemberState(): Promise<void> {
    const state = this.#stateMember;
    if (state === null) {
      return;
    }
    try {
      await state.set({ nickname: this.#nickname });
    } catch {
      // Member profile is presentational.
    }
  }
}

/** Formats a track as a queue item, exposed for tests of the session helpers. */
export const queueItemForTrack = (track: Track, id: string): QueueItem =>
  queueItemFromTrack(track, id);

/** Exposed for unit tests exercising near-end detection. */
export const isTrackNearEnd = (state: LoungeState): boolean =>
  isNearTrackEnd(state.playback.currentTime, state.playback.duration);
