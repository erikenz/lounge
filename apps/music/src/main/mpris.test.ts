import type { LoungeStore, Track } from "@lounge/core";
import { createLoungeStore } from "@lounge/core";
import type { PlaybackCommand, TransportAction } from "@lounge/ipc";
import { MPRIS_TRACK_PATH } from "@lounge/shell/mpris-mapping";
import type { MprisPlayerInterface } from "@lounge/shell/mpris-player";
import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MprisDeps } from "./mpris";
import type { MprisRootInterface } from "./mpris-root";

/**
 * Bus wiring. The D-Bus session is faked at the module boundary, so these tests
 * assert the two things that can actually be wrong here: that an unusable bus
 * degrades instead of crashing, and that commands reach the app's own delivery
 * paths. Everything value-shaped is covered in `mpris-mapping.test.ts`.
 */

const mocks = vi.hoisted(() => ({
  // Typed so assertions can read the changed-property dict back without
  // casting: the interface under test emits (player, changed, unknowns).
  emitPropertiesChanged: vi.fn<(iface: object, changed: object) => void>(),
  sessionBus: vi.fn<(...args: unknown[]) => unknown>(),
}));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- partial module double: the `import()` form types the factory against the full module and rejects these intentional partial mocks.
vi.mock("dbus-next", () => {
  class Interface {
    readonly $name: string;

    constructor(name: string) {
      this.$name = name;
    }

    static configureMembers(): void {
      /* the real one records member metadata; the getters under test are real */
    }

    static emitPropertiesChanged = mocks.emitPropertiesChanged;
  }

  return {
    NameFlag: { DO_NOT_QUEUE: 4 },
    RequestNameReply: {
      ALREADY_OWNER: 4,
      EXISTS: 3,
      IN_QUEUE: 2,
      PRIMARY_OWNER: 1,
    },
    // Only a `Metadata` read constructs one; the mapping tests cover that path.
    // oxlint-disable-next-line unicorn/consistent-function-scoping
    Variant: function Variant(
      this: { signature: string; value: unknown },
      signature: string,
      value: unknown
    ): void {
      this.signature = signature;
      this.value = value;
    },
    interface: {
      ACCESS_READ: "read",
      ACCESS_READWRITE: "readwrite",
      ACCESS_WRITE: "write",
      Interface,
    },
    sessionBus: mocks.sessionBus,
  };
});

const { startMpris } = await import("./mpris");

type ExportedInterface = MprisPlayerInterface | MprisRootInterface;

const track: Track = {
  author: "Some Artist",
  lengthSeconds: 213.5,
  thumbnails: [],
  title: "A Song",
  videoId: "abc123",
};

interface FakeBus {
  readonly disconnect: ReturnType<typeof vi.fn>;
  readonly exported: ExportedInterface[];
  readonly on: ReturnType<typeof vi.fn>;
  readonly requestName: ReturnType<typeof vi.fn>;
  readonly unexport: ReturnType<typeof vi.fn>;
}

const fakeBus = (options: {
  readonly fail?: Error;
  readonly reply?: number;
}): FakeBus => {
  const exported: ExportedInterface[] = [];
  return {
    disconnect: vi.fn<(...args: unknown[]) => unknown>(),
    exported,
    on: vi.fn<(...args: unknown[]) => unknown>(),
    requestName: vi.fn<(...args: unknown[]) => unknown>(async () =>
      options.fail === undefined
        ? await Promise.resolve(options.reply ?? 1)
        : await Promise.reject(options.fail)
    ),
    unexport: vi.fn<(...args: unknown[]) => unknown>(),
  };
};

/** The real contract, with the sinks narrowed to spies so calls are assertable. */
interface FakeDeps extends MprisDeps {
  readonly hasTransportTarget: () => boolean;
  readonly quit: Mock<() => void>;
  readonly raise: Mock<() => void>;
  readonly sendPlayback: Mock<(command: PlaybackCommand) => void>;
  readonly sendTransport: Mock<(action: TransportAction) => void>;
  readonly stateStore: LoungeStore;
}

/** A store with a paused, seekable track window and recording command sinks. */
const fakeDeps = (paused = true): FakeDeps => {
  const stateStore = createLoungeStore();
  stateStore.update({
    playback: { currentTime: 0, duration: 200, paused, volume: 1 },
  });
  return {
    hasTransportTarget: () => true,
    quit: vi.fn<(...args: unknown[]) => unknown>(),
    raise: vi.fn<(...args: unknown[]) => unknown>(),
    sendPlayback: vi.fn<(...args: unknown[]) => unknown>(),
    sendTransport: vi.fn<(...args: unknown[]) => unknown>(),
    stateStore,
    // The production loader, intercepted by the `dbus-next` mock above:
    // injected so "never loads" is an assertion about a spy.
    loadDbus: vi.fn<() => Promise<typeof import("dbus-next")>>(
      async () => await import("dbus-next")
    ),
  };
};

/** Wires the fake bus in and starts the service over the given dependencies. */
const start = async (bus: FakeBus | Error, deps = fakeDeps()) => {
  mocks.sessionBus.mockImplementation(() => {
    if (bus instanceof Error) {
      throw bus;
    }
    return {
      disconnect: bus.disconnect,
      export: (_path: string, iface: ExportedInterface) => {
        bus.exported.push(iface);
      },
      on: bus.on,
      requestName: bus.requestName,
      unexport: bus.unexport,
    };
  });

  return { deps, service: await startMpris(deps) };
};

const playerOf = (bus: FakeBus): MprisPlayerInterface =>
  bus.exported[1] as MprisPlayerInterface;

const rootOf = (bus: FakeBus): MprisRootInterface =>
  bus.exported[0] as MprisRootInterface;

const ORIGINAL_PLATFORM = Object.getOwnPropertyDescriptor(process, "platform");

/** Runs one assertion pass with `process.platform` faked, restoring it after. */
const withPlatform = async (
  platform: NodeJS.Platform,
  run: () => Promise<void>
): Promise<void> => {
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: platform,
  });
  try {
    await run();
  } finally {
    if (descriptor) {
      Object.defineProperty(process, "platform", descriptor);
    }
  }
};

describe("startMpris", () => {
  // These exercise the Linux-only MPRIS wiring. Pin the platform so the suite
  // covers the same bus code on every CI OS, then restore it after each case.
  beforeEach(() => {
    Object.defineProperty(process, "platform", {
      configurable: true,
      value: "linux",
    });
  });

  afterEach(() => {
    if (ORIGINAL_PLATFORM) {
      Object.defineProperty(process, "platform", ORIGINAL_PLATFORM);
    }
  });

  it("continues without MPRIS when there is no session bus", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bus = fakeBus({});

    const { service } = await start(new Error("no DBUS_SESSION_BUS_ADDRESS"));

    expect(service).toBeUndefined();
    expect(bus.requestName).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("continuing without MPRIS"),
      expect.anything()
    );

    warn.mockRestore();
  });

  it("continues without MPRIS when the bus refuses the name", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // 2 = in queue: another client owns it and nothing here would be reachable.
    const bus = fakeBus({ reply: 2 });

    const { service } = await start(bus);

    expect(service).toBeUndefined();
    expect(bus.disconnect).toHaveBeenCalledWith();

    warn.mockRestore();
  });

  it("continues without MPRIS when the name request fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bus = fakeBus({ fail: new Error("connection refused") });

    const { service } = await start(bus);

    expect(service).toBeUndefined();
    expect(bus.disconnect).toHaveBeenCalledWith();

    warn.mockRestore();
  });

  it("returns without loading dbus-next on a non-Linux platform", async () => {
    await withPlatform("darwin", async () => {
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const deps = fakeDeps();

      const service = await startMpris(deps);

      expect(service).toBeUndefined();
      // The gate precedes everything: no bus library, no session bus, no
      // interface modules — a Windows or macOS launch never pays for D-Bus.
      expect(deps.loadDbus).not.toHaveBeenCalled();
      expect(mocks.sessionBus).not.toHaveBeenCalled();

      info.mockRestore();
    });
  });

  it("continues without MPRIS when the bus library cannot load", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = {
      ...fakeDeps(),
      loadDbus: vi.fn<() => Promise<typeof import("dbus-next")>>(() =>
        Promise.reject(new Error("dbus-next missing from the bundle"))
      ),
    };

    const service = await startMpris(deps);

    expect(service).toBeUndefined();
    expect(mocks.sessionBus).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("dbus-next could not be loaded"),
      expect.anything()
    );

    warn.mockRestore();
  });

  it("exports the root and player interfaces", async () => {
    const bus = fakeBus({});

    const { service } = await start(bus);

    expect(bus.exported).toHaveLength(2);
    expect(rootOf(bus).Identity).toBe("Lounge Music");
    expect(rootOf(bus).CanSetFullscreen).toBe(false);
    expect(playerOf(bus).PlaybackStatus).toBe("Paused");
    expect(playerOf(bus).CanSeek).toBe(true);
    expect(playerOf(bus).CanSetLoopStatus).toBe(false);
    expect(playerOf(bus).CanSetShuffle).toBe(false);

    service?.dispose();
  });

  it("forwards commands to the app's own delivery paths", async () => {
    const bus = fakeBus({});
    const { deps, service } = await start(bus);
    const player = playerOf(bus);

    player.Next();
    player.Previous();
    // Paused: play/pause asks the page to start.
    player.PlayPause();
    // A D-Bus int64 arrives as a bigint: the relative offset is +2s.
    player.Seek(2_000_000n);
    player.Volume = 0.5;
    rootOf(bus).Quit();

    expect(deps.sendTransport.mock.calls).toStrictEqual([
      ["next"],
      ["previous"],
      ["play"],
    ]);
    expect(deps.sendPlayback.mock.calls).toStrictEqual([
      [{ seconds: 2, type: "seek" }],
      [{ type: "volume", value: 0.5 }],
    ]);
    expect(deps.quit).toHaveBeenCalledOnce();

    service?.dispose();
  });

  it("asks the page to pause once the store says it is playing", async () => {
    const bus = fakeBus({});
    const deps = fakeDeps(false);
    const { service } = await start(bus, deps);

    playerOf(bus).PlayPause();

    expect(deps.sendTransport).toHaveBeenCalledWith("pause");

    service?.dispose();
  });

  it("ignores SetPosition for a track that is not the one playing", async () => {
    const bus = fakeBus({});
    const { deps, service } = await start(bus);

    // Nothing is loaded, so the id a client believes in does not match.
    playerOf(bus).SetPosition(MPRIS_TRACK_PATH, 5_000_000);

    expect(deps.sendPlayback).not.toHaveBeenCalled();

    service?.dispose();
  });

  it("seeks when SetPosition names the track that is playing", async () => {
    const bus = fakeBus({});
    const deps = fakeDeps();
    deps.stateStore.update({ track });
    const { service } = await start(bus, deps);

    playerOf(bus).SetPosition(MPRIS_TRACK_PATH, 5_000_000);

    expect(deps.sendPlayback).toHaveBeenCalledWith({
      seconds: 5,
      type: "seek",
    });

    service?.dispose();
  });

  it("mirrors the store onto PropertiesChanged", async () => {
    const bus = fakeBus({});
    const { deps, service } = await start(bus);
    mocks.emitPropertiesChanged.mockClear();

    deps.stateStore.update({
      playback: { currentTime: 1, duration: 200, paused: false, volume: 1 },
    });

    expect(mocks.emitPropertiesChanged).toHaveBeenCalledWith(
      playerOf(bus),
      { PlaybackStatus: "Playing" },
      []
    );

    service?.dispose();
  });

  it("emits no PropertiesChanged when only the position moved", async () => {
    const bus = fakeBus({});
    const { deps, service } = await start(bus);
    mocks.emitPropertiesChanged.mockClear();

    // A `timeupdate` tick: same track, same duration, same pause state and
    // volume — nothing to tell a client about.
    deps.stateStore.update({
      playback: { currentTime: 1, duration: 200, paused: true, volume: 1 },
    });

    expect(mocks.emitPropertiesChanged).not.toHaveBeenCalled();

    service?.dispose();
  });

  it("still emits Metadata when the track changes", async () => {
    const bus = fakeBus({});
    const { deps, service } = await start(bus);
    mocks.emitPropertiesChanged.mockClear();

    deps.stateStore.update({ track });

    expect(mocks.emitPropertiesChanged).toHaveBeenCalledOnce();

    // The changed subset carries the Metadata dict alone.
    const [[, changed]] = mocks.emitPropertiesChanged.mock.calls;

    expect(Object.keys(changed)).toStrictEqual(["Metadata"]);

    service?.dispose();
  });

  it("still mirrors a duration change onto the capability flags", async () => {
    const bus = fakeBus({});
    const { deps, service } = await start(bus);
    mocks.emitPropertiesChanged.mockClear();

    // A duration that collapses to zero takes the seek capability with it.
    // (The metadata dict itself is track-shaped, so a duration-only change
    // cannot alter it — and emits nothing, as before.)
    deps.stateStore.update({
      playback: { currentTime: 0, duration: 0, paused: true, volume: 1 },
    });

    expect(mocks.emitPropertiesChanged).toHaveBeenCalledWith(
      playerOf(bus),
      { CanSeek: false },
      []
    );

    service?.dispose();
  });

  it("signals Seeked when the page jumps the position", async () => {
    const bus = fakeBus({});
    const { deps, service } = await start(bus);
    const seeked = vi.spyOn(playerOf(bus), "Seeked");

    deps.stateStore.update({
      playback: { currentTime: 30, duration: 200, paused: true, volume: 1 },
    });

    expect(seeked).toHaveBeenCalledWith(30_000_000);

    service?.dispose();
  });

  it("disposes once, disconnecting the bus", async () => {
    const bus = fakeBus({});
    const { service } = await start(bus);

    service?.dispose();
    service?.dispose();

    expect(bus.disconnect).toHaveBeenCalledOnce();
  });
});
