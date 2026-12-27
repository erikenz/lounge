import type {
  PluginContext,
  PluginDefinition,
  PluginRuntime,
} from "@lounge/plugin-kit";
import { ENABLED_PLUGINS_CONFIG_ID } from "@lounge/plugin-kit";
import type { ConfigStore } from "@lounge/store";
import { describe, expect, it, vi } from "vitest";

// The module under test is Electron glue; only its shutdown policy and its page
// seam are asserted here, and nothing in this file ever constructs a window.
// `getAllWindows` is the one static the seam reads, so the fake windows below can
// be handed to it directly.
const electron = vi.hoisted(() => ({ windows: [] as unknown[] }));

// oxlint-disable-next-line vitest/prefer-import-in-mock -- partial module double: the `import()` form types the factory against the full module and rejects these intentional partial mocks.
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

const {
  createOverlayGeometryStore,
  createPageInjectHost,
  disposePluginRuntime,
  enablePersistedPlugins,
  firstPartyPluginDefinitions,
  openPluginPanel,
} = await import("./plugins");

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

    expect(recorded.calls).toStrictEqual(["dispose"]);
  });

  it("is best-effort: a failing dispose never throws out of shutdown", () => {
    const recorded = recordingRuntime({ failing: true });

    expect(() => {
      disposePluginRuntime(recorded.runtime);
    }).not.toThrow();
    expect(recorded.calls).toStrictEqual(["dispose"]);
  });
});

/**
 * The first-run bootstrap loop, over a runtime that behaves like the kit's.
 *
 * `enable` is the whole contract this loop uses, and the kit persists the enable
 * list on every successful activate (`packages/plugin-kit/src/runtime.ts`), so the
 * stand-in writes through `setPluginConfig` too: what the store holds afterwards
 * is what a real first run leaves behind for the next launch.
 */
const startupFixture = (options: {
  readonly failingId: string;
  readonly persisted?: readonly string[];
}) => {
  const data = new Map<string, unknown>();
  if (options.persisted !== undefined) {
    data.set(ENABLED_PLUGINS_CONFIG_ID, { enabled: [...options.persisted] });
  }
  const enabled: string[] = [];
  const attempts: string[] = [];
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: a two-method config-store double on purpose; the plugin only reads and writes one config id through it.
  const configStore = {
    getPluginConfig: (pluginId: string) => data.get(pluginId),
    setPluginConfig: (pluginId: string, value: unknown) => {
      data.set(pluginId, structuredClone(value));
      return value;
    },
  } as unknown as ConfigStore;
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the failure path only reaches `disable`/`dispose`/`enable`; the rest of the runtime is never touched.
  const runtime = {
    disable: () => null,
    dispose: () => null,
    enable: (id: string) => {
      attempts.push(id);
      if (id === options.failingId) {
        return Promise.reject(new Error("setup threw"));
      }
      enabled.push(id);
      configStore.setPluginConfig(ENABLED_PLUGINS_CONFIG_ID, {
        enabled: [...enabled],
      });
      return Promise.resolve();
    },
    enabled: () => [...enabled],
  } as unknown as PluginRuntime;
  return { attempts, configStore, data, runtime };
};

describe("enablePersistedPlugins", () => {
  it("enables nothing on first run and persists an empty selection", async () => {
    const fixture = startupFixture({ failingId: "" });
    const failures = new Map<string, string>();

    const running = await enablePersistedPlugins(
      fixture.runtime,
      fixture.configStore,
      failures
    );

    expect(running).toStrictEqual([]);
    expect(fixture.attempts).toStrictEqual([]);
    expect(failures.size).toBe(0);
    // Persisted on first run too, so "all off" is indistinguishable from a list
    // the user cleared on purpose.
    expect(fixture.data.get(ENABLED_PLUGINS_CONFIG_ID)).toStrictEqual({
      enabled: [],
    });
  });

  it("keeps everything off when the persisted list was cleared on purpose", async () => {
    const fixture = startupFixture({ failingId: "", persisted: [] });

    const running = await enablePersistedPlugins(
      fixture.runtime,
      fixture.configStore,
      new Map<string, string>()
    );

    expect(running).toStrictEqual([]);
    expect(fixture.attempts).toStrictEqual([]);
    expect(fixture.data.get(ENABLED_PLUGINS_CONFIG_ID)).toStrictEqual({
      enabled: [],
    });
  });

  it("keeps a failed plugin in the persisted intent and retries it next launch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const persisted = firstPartyPluginDefinitions
      .slice(0, 3)
      .map((definition) => definition.id);
    const failing = persisted[1] ?? "";
    const fixture = startupFixture({ failingId: failing, persisted });
    const failures = new Map<string, string>();

    const running = await enablePersistedPlugins(
      fixture.runtime,
      fixture.configStore,
      failures
    );

    expect(running).toStrictEqual([persisted[0], persisted[2]]);
    expect(failures.get(failing)).toBe("setup threw");
    // The runtime persists each successful activate, so the failed id would be
    // dropped without the restore: the original intent (order included) stays.
    expect(fixture.data.get(ENABLED_PLUGINS_CONFIG_ID)).toStrictEqual({
      enabled: persisted,
    });

    // Next launch: the same persisted list is read and the failed plugin is
    // attempted again.
    const next = startupFixture({ failingId: "", persisted });
    await enablePersistedPlugins(
      next.runtime,
      next.configStore,
      new Map<string, string>()
    );

    expect(next.attempts).toStrictEqual(persisted);

    warn.mockRestore();
    info.mockRestore();
  });

  it("clears a stale failure when the plugin starts", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const persisted = [firstPartyPluginDefinitions[0]?.id ?? ""];
    const fixture = startupFixture({ failingId: "", persisted });
    const failures = new Map([[persisted[0] ?? "", "old failure"]]);

    await enablePersistedPlugins(
      fixture.runtime,
      fixture.configStore,
      failures
    );

    expect(failures.has(persisted[0] ?? "")).toBe(false);

    info.mockRestore();
  });
});

/** A window stand-in: a URL, an id, and its own `webContents` event emitter. */
const fakeWindow = (id: number, initialUrl: string) => {
  const listeners = new Map<string, (() => void)[]>();
  const scripts: string[] = [];
  let url = initialUrl;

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
      on: (type: string, listener: () => void) => {
        add(type, listener, false);
      },
      once: (type: string, listener: () => void) => {
        add(type, listener, true);
      },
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
    setUrl: (nextUrl: string) => {
      url = nextUrl;
    },
    window,
  };
};

const MUSIC_URL = "https://music.youtube.com/watch?v=1";

const withWindows = (windows: readonly { window: unknown }[]) => {
  electron.windows = windows.map((entry) => entry.window);
  return createPageInjectHost();
};

describe("createPageInjectHost", () => {
  it("runs the script in the music window only", async () => {
    const music = fakeWindow(1, MUSIC_URL);
    const overlay = fakeWindow(2, "data:text/html,panel");
    const seam = withWindows([music, overlay]).forPlugin("vim-mode");

    await seam.page("engine");

    expect(music.scripts).toStrictEqual(["engine"]);
    expect(overlay.scripts).toStrictEqual([]);
    expect(overlay.hasListener("did-finish-load")).toBe(false);
  });

  it("delivers a script queued before the music page finishes loading", async () => {
    const pending = fakeWindow(14, "");
    const overlay = fakeWindow(15, "data:text/html,panel");
    const seam = withWindows([pending, overlay]).forPlugin("duplicate-finder");

    await seam.page("engine");

    expect(pending.scripts).toStrictEqual([]);
    expect(pending.hasListener("did-finish-load")).toBe(true);
    expect(overlay.hasListener("did-finish-load")).toBe(false);

    pending.setUrl(MUSIC_URL);
    pending.emit("did-finish-load");

    expect(pending.scripts).toStrictEqual(["engine"]);

    pending.emit("did-finish-load");

    expect(pending.scripts).toStrictEqual(["engine", "engine"]);
  });

  it("does not deliver a pending script after it was cleared", async () => {
    const pending = fakeWindow(16, "about:blank");
    const host = withWindows([pending]);
    const seam = host.forPlugin("duplicate-finder");

    await seam.page("engine");
    host.clear("duplicate-finder");
    pending.setUrl(MUSIC_URL);
    pending.emit("did-finish-load");

    expect(pending.scripts).toStrictEqual([]);
  });

  it("runs the last script again when the window loads a new document", async () => {
    const music = fakeWindow(7, MUSIC_URL);
    const seam = withWindows([music]).forPlugin("vim-mode");

    await seam.page("engine");
    music.emit("did-finish-load");

    expect(music.scripts).toStrictEqual(["engine", "engine"]);
  });

  it("remembers each plugin's newest script, so a disable is what a reload re-runs", async () => {
    const music = fakeWindow(8, MUSIC_URL);
    const host = withWindows([music]);

    await host.forPlugin("vim-mode").page("engine");
    await host.forPlugin("vim-mode").page("teardown");
    music.emit("did-finish-load");

    expect(music.scripts).toStrictEqual(["engine", "teardown", "teardown"]);
  });

  it("keeps the other plugin's re-inject when one plugin is disabled", async () => {
    const music = fakeWindow(9, MUSIC_URL);
    const host = withWindows([music]);
    const vimMode = host.forPlugin("vim-mode");
    const lyrics = host.forPlugin("synced-lyrics");

    await vimMode.page("vim engine");
    await lyrics.page("lyrics payload");
    // What a disable looks like: the plugin replaces its own slot with teardown.
    await vimMode.page("vim teardown");
    music.emit("did-finish-load");

    expect(music.scripts).toStrictEqual([
      "vim engine",
      "lyrics payload",
      "vim teardown",
      "vim teardown",
      "lyrics payload",
    ]);
  });

  it("drops a window's memory when it is destroyed", async () => {
    const music = fakeWindow(10, MUSIC_URL);
    const seam = withWindows([music]).forPlugin("vim-mode");

    await seam.page("engine");
    music.emit("destroyed");
    music.emit("did-finish-load");

    expect(music.scripts).toStrictEqual(["engine"]);
  });

  it("re-runs nothing of a cleared plugin on later reloads", async () => {
    const music = fakeWindow(11, MUSIC_URL);
    const host = withWindows([music]);

    await host.forPlugin("vim-mode").page("vim engine");
    // What a disable looks like: the disposer delivers the teardown script to
    // the live document, then the app clears the plugin's slot.
    await host.forPlugin("vim-mode").page("vim teardown");
    host.clear("vim-mode");
    music.emit("did-finish-load");
    music.emit("did-finish-load");

    expect(music.scripts).toStrictEqual(["vim engine", "vim teardown"]);
  });

  it("keeps the other plugin's re-inject when a disabled plugin is cleared", async () => {
    const music = fakeWindow(12, MUSIC_URL);
    const host = withWindows([music]);
    const vimMode = host.forPlugin("vim-mode");
    const lyrics = host.forPlugin("synced-lyrics");

    await vimMode.page("vim engine");
    await lyrics.page("lyrics payload");
    await vimMode.page("vim teardown");
    host.clear("vim-mode");
    music.emit("did-finish-load");

    expect(music.scripts).toStrictEqual([
      "vim engine",
      "lyrics payload",
      "vim teardown",
      "lyrics payload",
    ]);
  });

  it("clearing an unknown plugin is a no-op", () => {
    const music = fakeWindow(13, MUSIC_URL);
    const host = withWindows([music]);

    expect(() => {
      host.clear("vim-mode");
    }).not.toThrow();
    expect(music.scripts).toStrictEqual([]);
  });
});

/**
 * The store under test touches only the plugin-config pair.
 *
 * Values are cloned on write like the real store does, so a test that passed a
 * live object by reference could not hide a mutation bug.
 */
const fakeGeometryConfigStore = (initial?: unknown) => {
  const data = new Map<string, unknown>(
    initial === undefined ? [] : [["overlay-geometry", initial]]
  );
  const store = {
    getPluginConfig: (pluginId: string) => data.get(pluginId),
    setPluginConfig: (pluginId: string, value: unknown) => {
      data.set(pluginId, structuredClone(value));
      return value;
    },
  };
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: a config-store double carrying only the two plugin-config methods the geometry store uses.
  return { data, store: store as unknown as ConfigStore };
};

describe("createOverlayGeometryStore", () => {
  it("round-trips one overlay's geometry through the config store", () => {
    const { data, store } = fakeGeometryConfigStore();
    const geometry = createOverlayGeometryStore(store);

    expect(geometry.read("synced-lyrics:panel")).toBeUndefined();

    geometry.write("synced-lyrics:panel", {
      height: 600,
      width: 480,
      x: 40,
      y: 50,
    });

    expect(geometry.read("synced-lyrics:panel")).toStrictEqual({
      height: 600,
      width: 480,
      x: 40,
      y: 50,
    });
    expect(data.get("overlay-geometry")).toStrictEqual({
      "synced-lyrics:panel": { height: 600, width: 480, x: 40, y: 50 },
    });
  });

  it("keeps the other panels' geometry when one moves", () => {
    const { store } = fakeGeometryConfigStore({
      "adblocker:panel": { x: 660, y: 640 },
    });
    const geometry = createOverlayGeometryStore(store);

    geometry.write("volume-step:panel", { x: 60, y: 770 });

    expect(geometry.read("adblocker:panel")).toStrictEqual({ x: 660, y: 640 });
    expect(geometry.read("volume-step:panel")).toStrictEqual({ x: 60, y: 770 });
  });

  it("drops entries that are not a usable geometry", () => {
    const { store } = fakeGeometryConfigStore({
      "broken:panel": { x: "left", y: 10 },
      "no-size:panel": { height: 400, width: 300 },
      "ok:panel": { x: 5, y: 6, width: 100, height: 200 },
    });
    const geometry = createOverlayGeometryStore(store);

    expect(geometry.read("broken:panel")).toBeUndefined();
    expect(geometry.read("no-size:panel")).toBeUndefined();
    expect(geometry.read("ok:panel")).toStrictEqual({
      height: 200,
      width: 100,
      x: 5,
      y: 6,
    });
  });

  it("ignores a stored value that is not an object", () => {
    const { store } = fakeGeometryConfigStore("nonsense");
    const geometry = createOverlayGeometryStore(store);

    expect(geometry.read("synced-lyrics:panel")).toBeUndefined();
    expect(() => {
      geometry.write("synced-lyrics:panel", { x: 1, y: 2 });
    }).not.toThrow();
  });
});

/**
 * The app's on-demand panel path, over stand-in lookups.
 *
 * `openPluginPanel` is the context menu's and settings dialog's entry point: a
 * panel cannot ask to be opened (the `plugin-command` that would open it can only
 * come FROM a panel), so this is what those clicks call.
 */
const panelTargets = (options: {
  readonly enabled?: boolean;
  readonly hasContext?: boolean;
  readonly openPanel?: () => void;
  readonly ownsPanel?: boolean;
}) => {
  const opening: string[] = [];
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: the menu path only reaches `ctx.overlay`; nothing else of the context is observable here.
  const context = { overlay: () => null } as unknown as PluginContext;
  const definition: PluginDefinition = {
    id: "volume-step",
    name: "Volume step",
    ...(options.ownsPanel === false
      ? {}
      : {
          openPanel: options.openPanel ?? (() => opening.push("panel")),
        }),
  };

  return {
    opening,
    targets: {
      context: () => (options.hasContext === false ? undefined : context),
      definition: () => definition,
      isEnabled: () => options.enabled !== false,
    },
  };
};

describe("openPluginPanel", () => {
  it("opens the panel of an enabled plugin with its own context", () => {
    const { opening, targets } = panelTargets({});

    openPluginPanel(targets, "volume-step");

    expect(opening).toStrictEqual(["panel"]);
  });

  it("refuses a disabled plugin: there is no context to open a panel with", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { opening, targets } = panelTargets({ enabled: false });

    openPluginPanel(targets, "volume-step");

    expect(opening).toStrictEqual([]);
    expect(warn).toHaveBeenCalledWith(
      '[lounge-music] plugin "volume-step" is not enabled'
    );

    warn.mockRestore();
  });

  it("refuses a plugin that owns no panel", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { targets } = panelTargets({ ownsPanel: false });

    expect(() => {
      openPluginPanel(targets, "volume-step");
    }).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      '[lounge-music] plugin "volume-step" owns no panel'
    );

    warn.mockRestore();
  });

  it("logs a failing open instead of throwing at the menu", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { targets } = panelTargets({
      openPanel: () => {
        throw new Error("Object has been destroyed");
      },
    });

    expect(() => {
      openPluginPanel(targets, "volume-step");
    }).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      "[lounge-music] panel open failed: volume-step",
      expect.any(Error)
    );

    warn.mockRestore();
  });
});
