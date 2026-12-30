import type { UpdateState } from "@lounge/ipc";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  return {
    app: { isPackaged: false },
    autoUpdater: {
      autoDownload: true,
      autoInstallEvent: "onQuit",
      checkForUpdates: vi.fn<(...args: unknown[]) => Promise<unknown>>(() =>
        Promise.resolve(null)
      ),
      crossOriginHeaders: undefined as
        | ((headerNames: string[]) => string[])
        | undefined,
      downloadUpdate: vi.fn<(...args: unknown[]) => Promise<unknown>>(() =>
        Promise.resolve({ updateFile: "/tmp/lounge-music-update" })
      ),
      on: vi.fn<
        (event: string, listener: (...args: unknown[]) => void) => void
      >((event: string, listener: (...args: unknown[]) => void) => {
        listeners.set(event, listener);
      }),
      quitAndInstall: vi.fn<(...args: unknown[]) => void>(),
    },
    listeners,
  };
});

// oxlint-disable-next-line vitest/prefer-import-in-mock -- partial module double: the `import()` form types the factory against the full module and rejects these intentional partial mocks.
vi.mock("electron", () => ({ app: mocks.app }));
// oxlint-disable-next-line vitest/prefer-import-in-mock -- partial module double: the `import()` form types the factory against the full module and rejects these intentional partial mocks.
vi.mock("electron-updater", () => ({ autoUpdater: mocks.autoUpdater }));

const {
  createUpdateController,
  resolveAutoUpdater,
  supportsInPlaceUpdates,
  UPDATE_CHECK_DELAY_MS,
} = await import("./updater");

/**
 * The mock facade as the resolver's parameter type sees it.
 *
 * SAFETY: the mock carries only the members the controller touches; the full
 * `AppUpdater` surface is the real module's concern, and the tests below assert
 * identity (the same object comes back out), not its shape.
 */
// oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above.
const facade = mocks.autoUpdater as unknown as import("./updater").AutoUpdater;

const REPOSITORY = "https://github.com/erikenz/lounge";

describe(resolveAutoUpdater, () => {
  it("takes the direct named export", () => {
    expect(resolveAutoUpdater({ autoUpdater: facade })).toBe(facade);
  });

  it("takes the export under default when the namespace hides it", () => {
    expect(resolveAutoUpdater({ default: { autoUpdater: facade } })).toBe(
      facade
    );
  });

  it("refuses a namespace that carries neither shape", () => {
    expect(() => resolveAutoUpdater({})).toThrow(/autoUpdater/u);
    expect(() =>
      resolveAutoUpdater({ default: { autoUpdater: undefined } })
    ).toThrow(/autoUpdater/u);
  });
});

describe(supportsInPlaceUpdates, () => {
  it("allows packaged macOS and Windows installs with an update config", () => {
    expect(
      supportsInPlaceUpdates({
        isPackaged: true,
        platform: "darwin",
        updateConfigPresent: true,
      })
    ).toBe(true);
    expect(
      supportsInPlaceUpdates({
        isPackaged: true,
        platform: "win32",
        updateConfigPresent: true,
      })
    ).toBe(true);
  });

  it("requires a signed bundle for in-place macOS updates", () => {
    expect(
      supportsInPlaceUpdates({
        isPackaged: true,
        macSigned: false,
        platform: "darwin",
        updateConfigPresent: true,
      })
    ).toBe(false);
    expect(
      supportsInPlaceUpdates({
        isPackaged: true,
        macSigned: true,
        platform: "darwin",
        updateConfigPresent: true,
      })
    ).toBe(true);
  });

  it("allows only an AppImage on Linux, not deb or pacman installs", () => {
    expect(
      supportsInPlaceUpdates({
        appImagePath: "/home/user/Lounge Music.AppImage",
        isPackaged: true,
        platform: "linux",
        updateConfigPresent: true,
      })
    ).toBe(true);
    expect(
      supportsInPlaceUpdates({
        isPackaged: true,
        platform: "linux",
        updateConfigPresent: true,
      })
    ).toBe(false);
    expect(
      supportsInPlaceUpdates({
        appImagePath: "",
        isPackaged: true,
        platform: "linux",
        updateConfigPresent: true,
      })
    ).toBe(false);
  });

  it("requires both a packaged app and an update config", () => {
    expect(
      supportsInPlaceUpdates({
        isPackaged: false,
        platform: "darwin",
        updateConfigPresent: true,
      })
    ).toBe(false);
    expect(
      supportsInPlaceUpdates({
        isPackaged: true,
        platform: "darwin",
        updateConfigPresent: false,
      })
    ).toBe(false);
  });
});

interface HarnessOptions {
  readonly checkOnStart?: boolean;
  readonly fakeUpdateVersion?: string;
  readonly isSupported?: boolean;
  readonly loadUpdater?: () => Promise<typeof import("electron-updater")>;
  readonly openExternal?: (url: string) => Promise<void>;
}

/** A fresh controller over a fresh loader spy, so counts are per test. */
const fakeController = (options: HarnessOptions = {}) => {
  const loadUpdater =
    options.loadUpdater ??
    vi.fn<() => Promise<typeof import("electron-updater")>>(
      async () => await import("electron-updater")
    );
  const onChange = vi.fn<(state: UpdateState) => void>();
  const openExternal =
    options.openExternal ??
    vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
  const controller = createUpdateController({
    currentVersion: "0.10.1",
    fakeUpdateVersion: options.fakeUpdateVersion,
    isCheckOnStart: () => options.checkOnStart ?? true,
    isSupported: () => options.isSupported ?? true,
    loadUpdater,
    logTag: "lounge-music",
    onChange,
    openExternal,
    persistCheckOnStart: vi.fn<(enabled: boolean) => void>(),
    repositoryUrl: REPOSITORY,
  });
  return { controller, loadUpdater, onChange, openExternal };
};

/** Arms a supported controller and waits for its event handlers to register. */
const startArmed = async (options: HarnessOptions = {}) => {
  const harness = fakeController(options);
  harness.controller.start();
  await vi.waitFor(() => {
    expect(mocks.listeners.has("update-downloaded")).toBe(true);
  });
  return harness;
};

const emit = (event: string, ...args: unknown[]): void => {
  const listener = mocks.listeners.get(event);
  if (listener === undefined) {
    throw new Error(`no listener registered for ${event}`);
  }
  listener(...args);
};

const emitAvailable = (version = "0.11.0"): void => {
  emit("update-available", { version });
};

const emitDownloaded = (version = "0.11.0"): void => {
  emit("update-downloaded", {
    downloadedFile: `/tmp/lounge-music-${version}`,
    files: [],
    path: "",
    releaseDate: "",
    version,
  });
};

describe("createUpdateController", () => {
  afterEach(() => {
    mocks.app.isPackaged = false;
    mocks.autoUpdater.autoDownload = true;
    mocks.autoUpdater.autoInstallEvent = "onQuit";
    mocks.autoUpdater.crossOriginHeaders = undefined;
    mocks.autoUpdater.checkForUpdates.mockReset();
    mocks.autoUpdater.checkForUpdates.mockResolvedValue(null);
    mocks.autoUpdater.downloadUpdate.mockReset();
    mocks.autoUpdater.downloadUpdate.mockResolvedValue({
      updateFile: "/tmp/lounge-music-update",
    });
    mocks.autoUpdater.quitAndInstall.mockReset();
    mocks.autoUpdater.on.mockClear();
    mocks.listeners.clear();
    vi.useRealTimers();
  });

  it("never loads electron-updater when this build cannot update itself", () => {
    const { controller, loadUpdater } = fakeController({
      isSupported: false,
    });

    controller.start();

    expect(loadUpdater).not.toHaveBeenCalled();
    expect(controller.state()).toMatchObject({
      canUpdate: false,
      release: null,
      status: "idle",
    });
  });

  it("previews an available update without loading the updater", () => {
    const { controller, loadUpdater, openExternal } = fakeController({
      isSupported: false,
      fakeUpdateVersion: "9.9.9",
    });

    controller.start();

    expect(loadUpdater).not.toHaveBeenCalled();
    expect(controller.state()).toMatchObject({
      canUpdate: true,
      release: {
        changelogUrl: `${REPOSITORY}/releases/tag/v9.9.9`,
        version: "9.9.9",
      },
      releasesUrl: `${REPOSITORY}/releases`,
      status: "available",
    });

    controller.downloadAndInstall();
    controller.openChangelog();
    controller.openReleases();

    expect(mocks.autoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("loads electron-updater lazily and never downloads or installs on its own", async () => {
    vi.useFakeTimers();
    const { controller, loadUpdater } = fakeController();

    controller.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(loadUpdater).toHaveBeenCalledOnce();
    expect(mocks.autoUpdater.autoDownload).toBe(false);
    expect(mocks.autoUpdater.autoInstallEvent).toBe("manual");
    expect(mocks.autoUpdater.crossOriginHeaders?.([])).toStrictEqual([]);
    expect(mocks.autoUpdater.on).toHaveBeenCalledTimes(5);
    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(controller.state().status).toBe("idle");
  });

  it("runs the one delayed check when the toggle is on", async () => {
    vi.useFakeTimers();
    const { controller } = fakeController();

    controller.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_DELAY_MS);

    expect(mocks.autoUpdater.checkForUpdates).toHaveBeenCalledOnce();
    expect(controller.state().status).toBe("checking");
  });

  it("does not schedule a startup check when the toggle is off, but checks when flipped on", async () => {
    const { controller } = await startArmed({ checkOnStart: false });

    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();

    controller.setCheckOnStart(true);

    expect(mocks.autoUpdater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it("publishes an available update without downloading it", async () => {
    const { controller } = await startArmed();

    controller.check();

    expect(controller.state().status).toBe("checking");

    emitAvailable("0.11.0");

    expect(controller.state()).toMatchObject({
      error: null,
      progressPercent: null,
      release: {
        changelogUrl: `${REPOSITORY}/releases/tag/v0.11.0`,
        version: "0.11.0",
      },
      status: "available",
    });

    expect(mocks.autoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("reports up-to-date after a check with no newer version", async () => {
    const { controller } = await startArmed();

    controller.check();
    emit("update-not-available", { version: "0.10.1" });

    expect(controller.state()).toMatchObject({
      release: null,
      status: "up-to-date",
    });
  });

  it("downloads on request and only installs after the download finishes", async () => {
    const { controller, onChange } = await startArmed();
    controller.check();
    emitAvailable("0.11.0");
    onChange.mockClear();

    controller.downloadAndInstall();

    expect(controller.state().status).toBe("downloading");
    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledOnce();
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();

    emit("download-progress", { percent: 42.4 });

    expect(controller.state().progressPercent).toBe(42);

    emit("download-progress", { percent: 42.4 });

    expect(onChange).toHaveBeenCalledTimes(2);

    emitDownloaded("0.11.0");

    expect(controller.state()).toMatchObject({
      progressPercent: 100,
      status: "installing",
    });

    expect(mocks.autoUpdater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it("surfaces an error and allows retrying the download", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { controller } = await startArmed();
    controller.check();
    emitAvailable("0.11.0");

    controller.downloadAndInstall();
    emit("error", new Error("offline while downloading"));

    expect(controller.state()).toMatchObject({
      error: "offline while downloading",
      progressPercent: null,
      status: "error",
    });

    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled();

    mocks.autoUpdater.downloadUpdate.mockClear();
    controller.downloadAndInstall();

    expect(mocks.autoUpdater.downloadUpdate).toHaveBeenCalledOnce();
    expect(controller.state().status).toBe("downloading");

    warn.mockRestore();
  });

  it("reports a rejected check without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { controller } = await startArmed();
    mocks.autoUpdater.checkForUpdates.mockRejectedValueOnce(
      new Error("no network")
    );

    controller.check();
    await vi.waitFor(() => {
      expect(controller.state().status).toBe("error");
    });

    expect(controller.state().error).toBe("no network");

    warn.mockRestore();
  });

  it("opens the release notes for the found version and the releases page otherwise", async () => {
    const openExternal = vi.fn<(url: string) => Promise<void>>(() =>
      Promise.resolve()
    );
    const { controller } = await startArmed({ openExternal });

    controller.openChangelog();

    expect(openExternal).toHaveBeenLastCalledWith(`${REPOSITORY}/releases`);

    controller.check();
    emitAvailable("0.11.0");
    controller.openChangelog();

    expect(openExternal).toHaveBeenLastCalledWith(
      `${REPOSITORY}/releases/tag/v0.11.0`
    );

    controller.openReleases();

    expect(openExternal).toHaveBeenLastCalledWith(`${REPOSITORY}/releases`);
  });

  it("degrades to an error state when the loader fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { controller } = fakeController({
      loadUpdater: () =>
        Promise.reject(new Error("bundle missing electron-updater")),
    });

    controller.start();
    await vi.waitFor(() => {
      expect(controller.state().status).toBe("error");
    });

    expect(controller.state()).toMatchObject({
      canUpdate: false,
      error: "bundle missing electron-updater",
    });
    expect(() => {
      controller.setCheckOnStart(true);
    }).not.toThrow();

    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();

    warn.mockRestore();
  });

  it("degrades to an error state when the namespace hides autoUpdater", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { controller } = fakeController({
      // SAFETY: the production bug — a namespace that carries no autoUpdater
      // in either interop shape — is not expressible in the module's types;
      // this injection is the regression test for it.
      loadUpdater: vi.fn<() => Promise<typeof import("electron-updater")>>(() =>
        Promise.resolve({} as typeof import("electron-updater"))
      ),
    });

    controller.start();
    await vi.waitFor(() => {
      expect(controller.state().status).toBe("error");
    });

    expect(controller.state().canUpdate).toBe(false);

    warn.mockRestore();
  });
});
