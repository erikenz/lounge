/* oxlint-disable vitest/require-top-level-describe -- the shared fake-timer hooks wrap every session suite in this file. */
import { createLoungeStore } from "@lounge/core";
import type { LoungeState, LoungeStore, Track } from "@lounge/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { generateRoomCode } from "./codes";
import { DEFAULT_CONFIG } from "./config";
import type { PlaybackState, QueueItem, RoomState, Tick } from "./protocol";
import { TogetherSession } from "./session";
import type { SessionDeps } from "./session";
import { createSimpleFakeJoin, FakeRoom } from "./test-support/fake-room";

const track = (videoId: string, title = `Track ${videoId}`): Track => ({
  author: "Artist",
  lengthSeconds: 120,
  thumbnails: [],
  title,
  videoId,
});

const initialLounge = (
  trackValue: Track | null,
  playback: Partial<LoungeState["playback"]> = {}
): LoungeState => ({
  lyrics: null,
  playability: null,
  playback: {
    currentTime: 0,
    duration: 120,
    paused: true,
    volume: 1,
    ...playback,
  },
  queue: [],
  track: trackValue,
  videoHookHealth: { hooked: true, lastEventAt: 1 },
});

const queueItem = (videoId: string, id = `item-${videoId}`): QueueItem => ({
  author: "Artist",
  durationSeconds: 120,
  id,
  title: `Track ${videoId}`,
  videoId,
});

const roomState = (overrides: Partial<RoomState> = {}): RoomState => ({
  epoch: 1,
  hostId: "host",
  joinOrder: ["host", "guest"],
  mode: "open",
  queue: [],
  version: 1,
  ...overrides,
});

const playbackState = (
  item: QueueItem | null,
  overrides: Partial<PlaybackState> = {}
): PlaybackState => ({
  epoch: 1,
  hostId: "host",
  item,
  paused: true,
  position: 0,
  revision: 1,
  updatedAt: 1,
  version: 1,
  ...overrides,
});

interface HarnessOptions {
  readonly stateStore?: LoungeStore;
  readonly joinPartyRoom: SessionDeps["joinPartyRoom"];
  readonly nickname?: string;
}

interface Harness {
  readonly session: TogetherSession;
  readonly stateStore: LoungeStore;
  readonly transportSent: string[];
  readonly seeks: number[];
  readonly speeds: number[];
  readonly scripts: string[];
  readonly promptNotices: () => number;
  readonly nickname: () => string;
  readonly flush: () => Promise<void>;
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const createHarness = (options: HarnessOptions): Harness => {
  const stateStore = options.stateStore ?? createLoungeStore();
  const transportSent: string[] = [];
  const seeks: number[] = [];
  const speeds: number[] = [];
  const scripts: string[] = [];
  let promptNotices = 0;
  let nickname = options.nickname ?? "Host";
  let counter = 0;
  const config = { ...DEFAULT_CONFIG, nickname };
  const patchPlayback = (patch: Partial<LoungeState["playback"]>): void => {
    stateStore.update({
      playback: { ...stateStore.get().playback, ...patch },
    });
  };
  const session = new TogetherSession({
    appId: "test-app",
    getCookieString: () => Promise.resolve(""),
    injectPage: (script) => {
      scripts.push(script);
      return Promise.resolve();
    },
    joinPartyRoom: options.joinPartyRoom,
    makeId: () => {
      counter += 1;
      return `id-${counter}`;
    },
    notifyPrompt: () => {
      promptNotices += 1;
    },
    playback: {
      seek: (seconds) => {
        seeks.push(seconds);
        patchPlayback({ currentTime: seconds });
      },
      setSpeed: (rate) => {
        speeds.push(rate);
      },
    },
    readConfig: () => ({ ...config, nickname }),
    stateStore,
    transport: {
      send: (action) => {
        transportSent.push(action);
        if (action === "play") {
          patchPlayback({ paused: false });
        } else if (action === "pause") {
          patchPlayback({ paused: true });
        }
      },
    },
    writeNickname: (value) => {
      nickname = value;
    },
  });
  return {
    flush,
    nickname: () => nickname,
    promptNotices: () => promptNotices,
    scripts,
    seeks,
    session,
    speeds,
    stateStore,
    transportSent,
  };
};

const createHost = async (
  initialState: LoungeState = initialLounge(null)
): Promise<{
  readonly harness: Harness;
  readonly room: FakeRoom;
}> => {
  const stateStore = createLoungeStore(initialState);
  const factory = createSimpleFakeJoin(
    () =>
      new FakeRoom({
        self: { peerId: "hp", userId: "host" },
      })
  );
  const harness = createHarness({
    joinPartyRoom: factory.joinPartyRoom,
    stateStore,
  });
  await harness.session.handlePanelAction("create-room");
  await flush();
  const [room] = factory.rooms;
  if (room === undefined) {
    throw new Error("host room was not created");
  }
  return { harness, room };
};

const createGuest = async (
  room: RoomState,
  playback: PlaybackState,
  initialState: LoungeState = initialLounge(
    track(playback.item?.videoId ?? "A"),
    { currentTime: 5, paused: false }
  ),
  users: readonly string[] = []
): Promise<{
  readonly harness: Harness;
  readonly room: FakeRoom;
  readonly code: string;
}> => {
  const stateStore = createLoungeStore(initialState);
  const code = generateRoomCode();
  const factory = createSimpleFakeJoin(
    () =>
      new FakeRoom({
        initialStates: {
          "lounge-playback": playback,
          "lounge-room": room,
        },
        initialUsers: users,
        self: { peerId: "gp", userId: "guest" },
      })
  );
  const harness = createHarness({
    joinPartyRoom: factory.joinPartyRoom,
    nickname: "Guest",
    stateStore,
  });
  await harness.session.handlePanelAction("join-room", { code });
  await flush();
  const [roomInstance] = factory.rooms;
  if (roomInstance === undefined) {
    throw new Error("guest room was not created");
  }
  return { code, harness, room: roomInstance };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TogetherSession host", () => {
  it("creates a room, seeds playback from the local player and sends a tick", async () => {
    const stateStore = createLoungeStore(
      initialLounge(track("A"), { currentTime: 12, paused: false })
    );
    const factory = createSimpleFakeJoin(
      () =>
        new FakeRoom({
          self: { peerId: "hp", userId: "host" },
        })
    );
    const harness = createHarness({
      joinPartyRoom: factory.joinPartyRoom,
      stateStore,
    });
    await harness.session.handlePanelAction("create-room");
    await flush();
    const [room] = factory.rooms;

    expect(room).toBeDefined();

    const savedRoom = room?.state<RoomState>("lounge-room")?.get();
    const savedPlayback = room?.state<PlaybackState>("lounge-playback")?.get();

    expect(savedRoom).toMatchObject({
      epoch: 1,
      hostId: "host",
      joinOrder: ["host"],
      mode: "open",
    });
    expect(savedPlayback?.item?.videoId).toBe("A");
    expect(savedPlayback?.paused).toBe(false);
    expect(savedPlayback?.position).toBe(12);

    const view = harness.session.getView();

    expect(view.phase).toBe("hosting");
    expect(view.isHost).toBe(true);
    expect(view.roomCode).toHaveLength(26);
    expect(view.canControl).toBe(true);

    const ticks = room?.action<Tick>("lounge-tick").sent ?? [];

    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.at(-1)?.data.item?.videoId).toBe("A");
  });

  it("publishes host pause, seek and track changes", async () => {
    const { harness, room } = await createHost(
      initialLounge(track("A"), { currentTime: 10, paused: false })
    );
    vi.advanceTimersByTime(1500);
    harness.stateStore.update({
      playback: {
        currentTime: 20,
        duration: 120,
        paused: true,
        volume: 1,
      },
    });
    await flush();
    let saved = room.state<PlaybackState>("lounge-playback")?.get();

    expect(saved?.paused).toBe(true);
    expect(saved?.position).toBe(20);

    harness.stateStore.update({
      playback: {
        currentTime: 42,
        duration: 120,
        paused: true,
        volume: 1,
      },
    });
    await flush();
    saved = room.state<PlaybackState>("lounge-playback")?.get();

    expect(saved?.position).toBe(42);

    harness.stateStore.update({
      playback: {
        currentTime: 0,
        duration: 90,
        paused: false,
        volume: 1,
      },
      track: track("B"),
    });
    await flush();
    saved = room.state<PlaybackState>("lounge-playback")?.get();

    expect(saved?.item?.videoId).toBe("B");
    expect(saved?.paused).toBe(false);
  });

  it("honours control requests per room mode", async () => {
    const { harness, room } = await createHost();
    const control = room.action<unknown>("lounge-control");
    control.emit(
      { items: [queueItem("B")], type: "queue-add" },
      {
        peerId: "gp",
        userId: "guest",
      }
    );
    await flush();

    expect(room.state<RoomState>("lounge-room")?.get().queue).toHaveLength(1);

    await harness.session.handlePanelAction("set-mode", "host-dj");
    control.emit(
      { type: "queue-remove", id: "item-B" },
      {
        peerId: "gp",
        userId: "guest",
      }
    );
    await flush();

    expect(room.state<RoomState>("lounge-room")?.get().queue).toHaveLength(1);

    control.emit(
      { item: queueItem("C"), type: "play-now" },
      {
        peerId: "gp",
        userId: "guest",
      }
    );
    await flush();

    expect(room.state<PlaybackState>("lounge-playback")?.get().item).toBeNull();

    await harness.session.handlePanelAction("set-mode", "host-only");
    control.emit(
      { items: [queueItem("D")], type: "queue-add" },
      {
        peerId: "gp",
        userId: "guest",
      }
    );
    await flush();

    expect(room.state<RoomState>("lounge-room")?.get().queue).toHaveLength(1);

    await harness.session.handlePanelAction("set-mode", "open");
    control.emit(
      { item: queueItem("E"), type: "play-now" },
      {
        peerId: "gp",
        userId: "guest",
      }
    );
    await flush();
    const playback = room.state<PlaybackState>("lounge-playback")?.get();

    expect(playback?.item?.videoId).toBe("E");
    expect(playback?.paused).toBe(true);
    expect(harness.scripts.some((script) => script.includes('"E"'))).toBe(true);
  });

  it("advances the queue when the host page reports ended, and pauses when empty", async () => {
    const { harness, room } = await createHost(
      initialLounge(track("A"), { currentTime: 119, paused: false })
    );
    const control = room.action<unknown>("lounge-control");
    control.emit(
      { items: [queueItem("B")], type: "queue-add" },
      {
        peerId: "gp",
        userId: "guest",
      }
    );
    await flush();
    await harness.session.handlePanelAction("page-ended");
    await flush();

    expect(room.state<RoomState>("lounge-room")?.get().queue).toHaveLength(0);

    const playback = room.state<PlaybackState>("lounge-playback")?.get();

    expect(playback?.item?.videoId).toBe("B");
    expect(harness.scripts.some((script) => script.includes('"B"'))).toBe(true);

    const empty = await createHost(
      initialLounge(track("Z"), { currentTime: 119, paused: false })
    );
    await empty.harness.session.handlePanelAction("page-ended");
    await flush();

    expect(empty.harness.transportSent).toContain("pause");
    expect(
      empty.room.state<PlaybackState>("lounge-playback")?.get().paused
    ).toBe(true);
  });

  it("sends host-left and leaves when the host leaves", async () => {
    const { harness, room } = await createHost();
    await harness.session.handlePanelAction("leave-room");
    await flush();

    expect(room.action<null>("lounge-hostleft").sent).toHaveLength(1);
    expect(room.left).toBe(true);
    expect(harness.session.getView().phase).toBe("idle");
    expect(harness.session.getView().notice).toBe("You left the room.");
  });

  it("ends the room for everyone when the host ends it", async () => {
    const { harness, room } = await createHost();
    await harness.session.handlePanelAction("end-room");
    await flush();

    expect(room.action<null>("lounge-ended").sent).toHaveLength(1);
    expect(room.left).toBe(true);
    expect(harness.session.getView().notice).toBe("You ended the room.");
  });

  it("takes the room over from the next member in join order after the grace period", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(queueItem("A"), { paused: false, position: 10 })
    );
    await harness.flush();

    expect(harness.session.getView().phase).toBe("joined");
    expect(harness.session.getView().hostReconnecting).toBe(false);

    vi.advanceTimersByTime(16_000);
    await vi.advanceTimersByTimeAsync(0);
    await flush();
    const nextRoom = room.state<RoomState>("lounge-room")?.get();
    const nextPlayback = room.state<PlaybackState>("lounge-playback")?.get();

    expect(nextRoom?.hostId).toBe("guest");
    expect(nextRoom?.epoch).toBe(2);
    expect(nextPlayback).toMatchObject({
      epoch: 2,
      hostId: "guest",
    });
    expect(nextPlayback?.item?.videoId).toBe("A");

    const view = harness.session.getView();

    expect(view.isHost).toBe(true);
    expect(view.phase).toBe("hosting");
    expect(view.notice).toBe("You are now the host.");
    expect(room.action<Tick>("lounge-tick").sent.length).toBeGreaterThan(0);
  });

  it("does not hand off if the host returns within the grace period", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(queueItem("A"), { paused: false, position: 10 })
    );
    await harness.flush();
    vi.advanceTimersByTime(5000);

    expect(harness.session.getView().hostReconnecting).toBe(true);

    room.addUser("host");
    vi.advanceTimersByTime(20_000);
    await flush();

    expect(room.state<RoomState>("lounge-room")?.get()).toMatchObject({
      epoch: 1,
      hostId: "host",
    });
    expect(harness.session.getView().isHost).toBe(false);
    expect(harness.session.getView().hostReconnecting).toBe(false);
  });

  it("hands off quickly when the host announces an explicit leave", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(queueItem("A"), { paused: false, position: 10 })
    );
    await harness.flush();
    room.action<null>("lounge-hostleft").emit(null, {
      peerId: "hp",
      userId: "host",
    });
    vi.advanceTimersByTime(2000);
    await flush();

    expect(room.state<RoomState>("lounge-room")?.get().hostId).toBe("guest");
  });
});

describe("TogetherSession guest", () => {
  it("joins a room, navigates to the host item and seeks to the host position", async () => {
    const item = queueItem("A");
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(item, { paused: false, position: 10 }),
      initialLounge(null)
    );
    const view = harness.session.getView();

    expect(view.phase).toBe("joined");
    expect(view.isHost).toBe(false);
    expect(view.current?.videoId).toBe("A");
    expect(harness.scripts.some((script) => script.includes('"A"'))).toBe(true);

    const sync = room.action<null>("lounge-sync").sent;

    expect(sync.length).toBeGreaterThan(0);
    expect(sync.at(-1)?.target).toBe("host");

    harness.stateStore.update({
      playback: {
        currentTime: 0.2,
        duration: 120,
        paused: false,
        volume: 1,
      },
      track: track("A"),
    });
    await flush();

    expect(harness.speeds).toContain(1);
    expect(harness.seeks.some((seek) => Math.abs(seek - 10) < 1)).toBe(true);
    expect(harness.transportSent).not.toContain("pause");
    expect(room.left).toBe(false);
  });

  it("applies host ticks and ignores ticks from non-hosts", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(queueItem("A"), { paused: false, position: 10 })
    );
    await harness.flush();
    vi.advanceTimersByTime(1000);
    harness.stateStore.update({
      playback: {
        currentTime: 11,
        duration: 120,
        paused: false,
        volume: 1,
      },
    });
    await flush();
    const tickAction = room.action<Tick>("lounge-tick");
    tickAction.emit(
      {
        epoch: 1,
        item: queueItem("A"),
        paused: true,
        position: 30,
        revision: 2,
        sentAt: Date.now(),
      },
      { peerId: "evil", userId: "stranger" }
    );

    expect(harness.session.getView().prompt).toBeNull();
    expect(harness.transportSent).not.toContain("pause");

    tickAction.emit(
      {
        epoch: 1,
        item: queueItem("A"),
        paused: true,
        position: 30,
        revision: 2,
        sentAt: Date.now(),
      },
      { peerId: "hp", userId: "host" }
    );
    vi.advanceTimersByTime(1000);
    await flush();

    expect(harness.transportSent).toContain("pause");
    expect(harness.seeks.some((seek) => Math.abs(seek - 30) < 0.1)).toBe(true);
  });

  it("prompts open-collaboration guests to play now or add to the queue", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(queueItem("A"), { paused: false, position: 5 })
    );
    await harness.flush();
    vi.advanceTimersByTime(1500);
    harness.stateStore.update({
      playback: {
        currentTime: 0,
        duration: 120,
        paused: false,
        volume: 1,
      },
      track: track("B"),
    });
    await flush();
    const view = harness.session.getView();

    expect(view.prompt).toMatchObject({
      item: { videoId: "B" },
      kind: "play-or-queue",
    });
    expect(harness.transportSent).toContain("pause");
    expect(harness.promptNotices()).toBe(1);

    await harness.session.handlePanelAction("prompt-choice", {
      choice: "queue",
    });
    await flush();
    const control = room.action<unknown>("lounge-control").sent;

    expect(control).toHaveLength(1);
    expect(control[0]?.target).toBe("host");
    expect(control[0]?.data).toMatchObject({
      items: [{ videoId: "B" }],
      type: "queue-add",
    });
    expect(harness.session.getView().prompt).toBeNull();
    expect(harness.scripts.at(-1)).toContain('"A"');
  });

  it("prompts a guest when the host has nothing playing yet", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(null, { paused: true }),
      initialLounge(null)
    );
    await harness.flush();
    vi.advanceTimersByTime(1500);
    harness.stateStore.update({
      playback: {
        currentTime: 0,
        duration: 120,
        paused: false,
        volume: 1,
      },
      track: track("B"),
    });
    await flush();

    expect(harness.session.getView().prompt).toMatchObject({
      item: { videoId: "B" },
      kind: "play-or-queue",
    });
    expect(harness.transportSent).toContain("pause");
    expect(harness.promptNotices()).toBe(1);

    await harness.session.handlePanelAction("prompt-choice", {
      choice: "queue",
    });
    await flush();

    expect(
      room.action<unknown>("lounge-control").sent.at(-1)?.data
    ).toMatchObject({
      items: [{ videoId: "B" }],
      type: "queue-add",
    });
    expect(harness.session.getView().prompt).toBeNull();
  });

  it("queues-only prompt in Host DJ mode and reverts selection in Host only mode", async () => {
    const hostDj = await createGuest(
      roomState({ mode: "host-dj" }),
      playbackState(queueItem("A"), { paused: false, position: 5 })
    );
    await hostDj.harness.flush();
    vi.advanceTimersByTime(1500);
    hostDj.harness.stateStore.update({
      playback: { currentTime: 0, duration: 120, paused: false, volume: 1 },
      track: track("B"),
    });
    await hostDj.harness.flush();

    expect(hostDj.harness.session.getView().prompt?.kind).toBe("queue-only");

    const hostOnly = await createGuest(
      roomState({ mode: "host-only" }),
      playbackState(queueItem("A"), { paused: false, position: 5 })
    );
    await hostOnly.harness.flush();
    vi.advanceTimersByTime(1500);
    hostOnly.harness.stateStore.update({
      playback: { currentTime: 0, duration: 120, paused: false, volume: 1 },
      track: track("B"),
    });
    await hostOnly.harness.flush();

    expect(hostOnly.harness.session.getView().prompt).toBeNull();
    expect(hostOnly.harness.session.getView().notice).toBe(
      "Host controls playback."
    );
    expect(hostOnly.harness.scripts.at(-1)).toContain('"A"');
  });

  it("sends play-now requests in open mode and waits for the host item", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(queueItem("A"), { paused: false, position: 5 })
    );
    await harness.flush();
    vi.advanceTimersByTime(1500);
    harness.stateStore.update({
      playback: { currentTime: 0, duration: 120, paused: false, volume: 1 },
      track: track("B"),
    });
    await harness.flush();
    await harness.session.handlePanelAction("prompt-choice", {
      choice: "play",
    });
    await flush();
    const { sent } = room.action<unknown>("lounge-control");

    expect(sent.at(-1)?.data).toMatchObject({
      item: { videoId: "B" },
      type: "play-now",
    });
    expect(harness.session.getView().prompt).toBeNull();
  });

  it("detects the host leaving and reports the room error", async () => {
    const { harness, room } = await createGuest(
      roomState(),
      playbackState(queueItem("A"), { paused: false, position: 5 })
    );
    await harness.flush();
    room.emitError("relay-failed", "all signaling relays failed");

    expect(harness.session.getView().notice).toContain("relay-failed");
    expect(harness.session.getView().notice).toContain(
      "all signaling relays failed"
    );
  });

  it("times out joining a room with no host", async () => {
    const code = generateRoomCode();
    const factory = createSimpleFakeJoin(
      () =>
        new FakeRoom({
          self: { peerId: "gp", userId: "guest" },
        })
    );
    const harness = createHarness({ joinPartyRoom: factory.joinPartyRoom });
    const joining = harness.session.handlePanelAction("join-room", { code });
    await vi.advanceTimersByTimeAsync(16_000);
    await joining;
    await flush();
    const view = harness.session.getView();

    expect(view.phase).toBe("idle");
    expect(view.error).toContain("No host answered");
    expect(factory.rooms[0]?.left).toBe(true);
  });
});

describe("TogetherSession playlist imports", () => {
  it("rejects invalid playlist input and host-only queue edits", async () => {
    const { harness } = await createGuest(
      roomState({ mode: "host-only" }),
      playbackState(queueItem("A"), { paused: false, position: 5 })
    );
    await harness.flush();
    const result = await harness.session.handlePanelAction("import-playlist", {
      url: "https://www.youtube.com/playlist?list=PLabc12345678",
    });

    expect(result).toMatchObject({
      error: "The host controls the queue in this mode.",
      ok: false,
    });

    const invalid = await harness.session.handlePanelAction("import-playlist", {
      url: "not a playlist",
    });

    expect(invalid).toMatchObject({ ok: false });
  });
});
