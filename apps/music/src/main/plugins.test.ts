import type { PluginRuntime } from "@lounge/plugin-kit";
import { describe, expect, it, vi } from "vitest";

// The module under test is Electron glue; only its shutdown policy and its page
// seam are asserted here, and nothing in this file ever constructs a window.
// `getAllWindows` is the one static the seam reads, so the fake windows below can
// be handed to it directly.
const electron = vi.hoisted(() => ({ windows: [] as unknown[] }));

vi.mock("electron", () => {
  const reason = "this test never creates a window";
  const BrowserWindow = () => {
    throw new Error(reason);
  };
  Object.assign(BrowserWindow, {
    getAllWindows: () => electron.windows,
  });
  return {
    BrowserWindow,
    globalShortcut: { register: () => false, unregister: () => null },
  };
});

const { createPageInjectSeam, disposePluginRuntime } =
  await import("./plugins");

interface RecordingRuntime {
  readonly calls: readonly string[];
  readonly runtime: PluginRuntime;
}

/**
 * A runtime that records what shutdown does to it. `dispose` is the only teardown
 * entry point shutdown may use: `disable` would drop the id from the persisted
 * enable list and lose the user's selection.
 */
const recordingRuntime = (
  options: { readonly failing?: boolean } = {}
): RecordingRuntime => {
  const calls: string[] = [];
  const runtime: PluginRuntime = {
    disable: (id: string) => {
      calls.push(`disable:${id}`);
    },
    dispose: () => {
      calls.push("dispose");
      if (options.failing === true) {
        throw new Error("Object has been destroyed");
      }
    },
    enable: () => Promise.resolve(),
    enabled: () => ["precise-volume", "volume-step"],
  };
  return { calls, runtime };
};

describe("disposePluginRuntime", () => {
  it("disposes without disabling, so the persisted enable list survives", () => {
    const recorded = recordingRuntime();

    disposePluginRuntime(recorded.runtime);

    expect(recorded.calls).toEqual(["dispose"]);
  });

  it("is best-effort: a failing dispose never throws out of shutdown", () => {
    const recorded = recordingRuntime({ failing: true });

    expect(() => disposePluginRuntime(recorded.runtime)).not.toThrow();
    expect(recorded.calls).toEqual(["dispose"]);
  });
});

/** A window stand-in: a URL, an id, and its own `webContents` event emitter. */
const fakeWindow = (id: number, url: string) => {
  const listeners = new Map<string, (() => void)[]>();
  const scripts: string[] = [];

  const add = (type: string, listener: () => void, once: boolean): void => {
    const wrapped = once
      ? () => {
          listeners.set(
            type,
            (listeners.get(type) ?? []).filter((entry) => entry !== wrapped)
          );
          listener();
        }
      : listener;
    listeners.set(type, [...(listeners.get(type) ?? []), wrapped]);
  };

  const window = {
    isDestroyed: () => false,
    webContents: {
      executeJavaScript: (script: string) => {
        scripts.push(script);
        return Promise.resolve();
      },
      getURL: () => url,
      id,
      isDestroyed: () => false,
      on: (type: string, listener: () => void) => add(type, listener, false),
      once: (type: string, listener: () => void) => add(type, listener, true),
      send: () => null,
    },
  };

  return {
    /** Fires a window event, as Electron would after the page finished loading. */
    emit: (type: string) => {
      // The bucket is captured first: a `once` listener replaces the map entry
      // while it fires, which leaves this array untouched mid-loop.
      for (const listener of listeners.get(type) ?? []) {
        listener();
      }
    },
    hasListener: (type: string) => (listeners.get(type) ?? []).length > 0,
    scripts,
    window,
  };
};

const MUSIC_URL = "https://music.youtube.com/watch?v=1";

const withWindows = (windows: readonly { window: unknown }[]) => {
  electron.windows = windows.map((entry) => entry.window);
  return createPageInjectSeam();
};

describe("createPageInjectSeam", () => {
  it("runs the script in the music window only", async () => {
    const music = fakeWindow(1, MUSIC_URL);
    const overlay = fakeWindow(2, "data:text/html,panel");
    const seam = withWindows([music, overlay]);

    await seam.page("engine");

    expect(music.scripts).toEqual(["engine"]);
    expect(overlay.scripts).toEqual([]);
    expect(overlay.hasListener("did-finish-load")).toBe(false);
  });

  it("runs the last script again when the window loads a new document", async () => {
    const music = fakeWindow(7, MUSIC_URL);
    const seam = withWindows([music]);

    await seam.page("engine");
    music.emit("did-finish-load");

    expect(music.scripts).toEqual(["engine", "engine"]);
  });

  it("remembers the newest script, so a disable is what a reload re-runs", async () => {
    const music = fakeWindow(8, MUSIC_URL);
    const seam = withWindows([music]);

    await seam.page("engine");
    await seam.page("teardown");
    music.emit("did-finish-load");

    expect(music.scripts).toEqual(["engine", "teardown", "teardown"]);
  });

  it("stays quiet after the toggle is cleared, and re-arms when it is set", async () => {
    const music = fakeWindow(9, MUSIC_URL);
    const seam = withWindows([music]);

    await seam.page("engine");
    seam.setAutoReinject(false);
    music.emit("did-finish-load");
    expect(music.scripts).toEqual(["engine"]);

    seam.setAutoReinject(true);
    music.emit("did-finish-load");
    expect(music.scripts).toEqual(["engine", "engine"]);
  });

  it("drops a window's memory when it is destroyed", async () => {
    const music = fakeWindow(10, MUSIC_URL);
    const seam = withWindows([music]);

    await seam.page("engine");
    music.emit("destroyed");
    music.emit("did-finish-load");

    expect(music.scripts).toEqual(["engine"]);
  });
});
