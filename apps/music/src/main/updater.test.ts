/**
 * The updater's two pure decisions: is this feed the one we asked for, and where
 * is the feed for this artifact.
 *
 * The module under test is Electron glue around `electron-updater`, so both are
 * faked here: nothing in this file touches the network, a window or a package.
 * What is asserted is exactly what #47 needs — a feed signed by another key, or
 * changed after signing, does not verify — and that the URL builder points at the
 * document beside the artifacts rather than at a second copy of the feed.
 *
 * The controller behavior added with #74 is tested here too: which runs load
 * `electron-updater` at all. The loader is injected, so "never loads" is an
 * assertion about a spy, not about module state a test cannot see.
 */
import { generateKeyPairSync, sign } from "node:crypto";

import type { AppUpdater, UpdateDownloadedEvent } from "electron-updater";
import { afterEach, describe, expect, it, vi } from "vitest";

type FeedVerifier = (
  updater: AppUpdater,
  info: UpdateDownloadedEvent
) => Promise<boolean>;

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  return {
    /** Mutable, so one test file can cover unpackaged and AppImage runs. */
    app: { isPackaged: false },
    autoUpdater: {
      autoDownload: false,
      autoInstallOnAppQuit: true,
      checkForUpdates: vi.fn<(...args: unknown[]) => unknown>(async () => {}),
      on: vi.fn<
        (event: string, listener: (...args: unknown[]) => void) => void
      >((event: string, listener: (...args: unknown[]) => void) => {
        listeners.set(event, listener);
      }),
      quitAndInstall: vi.fn<(...args: unknown[]) => unknown>(),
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
  feedUrlFor,
  resolveAutoUpdater,
  UPDATE_CHECK_DELAY_MS,
  verifyFeedSignature,
} = await import("./updater");

/** A key pair standing in for the release key a maintainer would generate. */
const releaseKey = generateKeyPairSync("ed25519");

/** A second key, so a signature by the wrong one can be tried. */
const otherKey = generateKeyPairSync("ed25519");

const exportedKey = (pair: typeof releaseKey): string =>
  pair.publicKey.export({ format: "der", type: "spki" }).toString("base64");

const RELEASE_KEY = exportedKey(releaseKey);

/** A feed document, as `electron-updater` would read it. */
const FEED = Buffer.from(
  "version: 0.8.0\nfiles:\n  - url: lounge-music-x86_64.AppImage\n    sha512: abc\n"
);

const signedFeed = (feed: Buffer = FEED): Buffer =>
  sign(null, feed, releaseKey.privateKey);

/**
 * The mock facade as the resolver's parameter type sees it.
 *
 * SAFETY: the mock carries only the members the controller touches; the full
 * `AppUpdater` surface is the real module's concern, and the tests below assert
 * identity (the same object comes back out), not its shape.
 */
// oxlint-disable-next-line anti-slop/no-chained-type-assertions -- SAFETY: see above.
const facade = mocks.autoUpdater as unknown as import("./updater").AutoUpdater;

describe("resolveAutoUpdater", () => {
  it("takes the direct named export", () => {
    expect(resolveAutoUpdater({ autoUpdater: facade })).toBe(facade);
  });

  it("takes the export under default when the namespace hides it", () => {
    // The shape Node's ESM loader answers in production: electron-updater's
    // `autoUpdater` is a lazy getter on `module.exports`, which
    // cjs-module-lexer cannot see, so the namespace only carries it under
    // `default`. Assuming the direct export is what silently killed the
    // packaged update check (issue #74's lazy load).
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

describe("verifyFeedSignature", () => {
  it("accepts a feed signed by the pinned key", () => {
    expect(verifyFeedSignature(RELEASE_KEY, FEED, signedFeed())).toBe(true);
  });

  it("refuses a feed that changed after it was signed", () => {
    const tampered = Buffer.from(
      FEED.toString().replace("0.8.0", "0.9.0"),
      "utf-8"
    );

    expect(verifyFeedSignature(RELEASE_KEY, tampered, signedFeed())).toBe(
      false
    );
  });

  it("refuses a signature made by another key", () => {
    const foreign = sign(null, FEED, otherKey.privateKey);

    expect(verifyFeedSignature(RELEASE_KEY, FEED, foreign)).toBe(false);
    expect(verifyFeedSignature(exportedKey(otherKey), FEED, foreign)).toBe(
      true
    );
  });

  it("refuses everything while no key is pinned", () => {
    expect(verifyFeedSignature("", FEED, signedFeed())).toBe(false);
  });

  it("refuses a pin that is not a public key and a signature of the wrong shape", () => {
    expect(verifyFeedSignature("not a key", FEED, signedFeed())).toBe(false);
    expect(verifyFeedSignature(RELEASE_KEY, FEED, Buffer.alloc(8))).toBe(false);
  });
});

describe("feedUrlFor", () => {
  it("points at the feed in the release the artifact came from", () => {
    expect(
      feedUrlFor(
        "https://github.com/erikenz/lounge/releases/download/v0.8.0/lounge-music-x86_64.AppImage"
      )
    ).toBe(
      "https://github.com/erikenz/lounge/releases/download/v0.8.0/latest-linux.yml"
    );
  });

  it("keeps the directory it was given, not the artifact name", () => {
    expect(
      feedUrlFor(
        "https://updates.example.test/lounge/0.8.0/lounge-music.AppImage"
      )
    ).toBe("https://updates.example.test/lounge/0.8.0/latest-linux.yml");
  });
});

/** A fresh controller over a fresh loader spy, so counts are per test. */
const fakeController = (
  overrides: Partial<Parameters<typeof createUpdateController>[0]> = {}
) => {
  // The loader is the production dynamic import, intercepted by the
  // `electron-updater` mock above: fully typed, and the assertions below read
  // the same facade object the controller receives.
  const loadUpdater = vi.fn<() => Promise<typeof import("electron-updater")>>(
    async () => await import("electron-updater")
  );
  const controller = createUpdateController({
    isCheckOnStart: () => true,
    onChange: vi.fn<(...args: unknown[]) => unknown>(),
    openExternal: vi.fn<(url: string) => Promise<void>>(async () => {}),
    persistCheckOnStart: vi.fn<(...args: unknown[]) => unknown>(),
    repositoryUrl: "https://github.com/erikenz/lounge",
    loadUpdater,
    ...overrides,
  });
  return { controller, loadUpdater };
};

/** Delivers the `update-downloaded` event the activated controller registered. */
const emitDownloaded = (version = "9.9.9"): void => {
  const listener = mocks.listeners.get("update-downloaded");

  if (listener === undefined) {
    throw new Error("update-downloaded listener was not registered");
  }

  listener({
    downloadedFile: `/tmp/lounge-music-${version}.AppImage`,
    files: [],
    path: "",
    releaseDate: "",
    version,
  });
};

/** Arms a packaged AppImage run and waits for the updater handlers to register. */
const startArmed = async (
  overrides: Partial<Parameters<typeof createUpdateController>[0]> = {}
) => {
  mocks.app.isPackaged = true;
  vi.stubEnv("APPIMAGE", "/tmp/lounge-music.AppImage");
  const harness = fakeController(overrides);

  harness.controller.start();
  await vi.waitFor(() => {
    expect(mocks.listeners.has("update-downloaded")).toBe(true);
  });

  return harness;
};

describe("createUpdateController", () => {
  afterEach(() => {
    mocks.app.isPackaged = false;
    mocks.autoUpdater.autoInstallOnAppQuit = true;
    mocks.autoUpdater.checkForUpdates.mockClear();
    mocks.autoUpdater.on.mockClear();
    mocks.listeners.clear();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("never loads electron-updater on an unpackaged run", () => {
    const { controller, loadUpdater } = fakeController();

    controller.start();

    expect(loadUpdater).not.toHaveBeenCalled();
    expect(controller.state().ready).toBeNull();
  });

  it("never loads electron-updater on a packaged non-AppImage run", () => {
    mocks.app.isPackaged = true;
    const { controller, loadUpdater } = fakeController();

    controller.start();

    expect(loadUpdater).not.toHaveBeenCalled();
  });

  it("never loads electron-updater for a fake-update preview", () => {
    mocks.app.isPackaged = true;
    vi.stubEnv("APPIMAGE", "/tmp/lounge-music.AppImage");
    const { controller, loadUpdater } = fakeController({
      fakeUpdateVersion: "9.9.9",
    });

    controller.start();

    expect(loadUpdater).not.toHaveBeenCalled();
    expect(controller.state().ready?.version).toBe("9.9.9");
  });

  it("loads electron-updater lazily on a packaged AppImage run", async () => {
    vi.useFakeTimers();
    mocks.app.isPackaged = true;
    vi.stubEnv("APPIMAGE", "/tmp/lounge-music.AppImage");
    const { controller, loadUpdater } = fakeController();

    controller.start();
    // `start` arms, then the load resolves; flush it before asserting.
    await vi.advanceTimersByTimeAsync(0);

    expect(loadUpdater).toHaveBeenCalledOnce();
    expect(mocks.autoUpdater.autoDownload).toBe(true);
    // Fail-closed: install-on-quit stays off until a downloaded feed verifies.
    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);
    // Available, not-available, downloaded, error: the four bus events.
    expect(mocks.autoUpdater.on).toHaveBeenCalledTimes(4);
    // Arming schedules the check; nothing has checked yet.
    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();
  });

  it("runs the one delayed check when the toggle is on", async () => {
    vi.useFakeTimers();
    mocks.app.isPackaged = true;
    vi.stubEnv("APPIMAGE", "/tmp/lounge-music.AppImage");
    const { controller } = fakeController();

    controller.start();
    // The load resolves, arming the timer, before the clock advances.
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_DELAY_MS);

    expect(mocks.autoUpdater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it("does not schedule a check when the toggle is off", async () => {
    mocks.app.isPackaged = true;
    vi.stubEnv("APPIMAGE", "/tmp/lounge-music.AppImage");
    const { controller } = fakeController({
      isCheckOnStart: () => false,
    });

    controller.start();
    await vi.waitFor(() => {
      // All four handlers registered: the activation has fully run.
      expect(mocks.autoUpdater.on).toHaveBeenCalledTimes(4);
    });

    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();

    // Flipping the toggle on is what triggers an immediate check.
    controller.setCheckOnStart(true);

    expect(mocks.autoUpdater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it("keeps install-on-quit off while feed verification is in flight", async () => {
    let settle: ((trusted: boolean) => void) | undefined;
    const verifier = vi.fn<FeedVerifier>(
      () =>
        // oxlint-disable-next-line promise/avoid-new -- SAFETY: a deferred lets the test observe the controller while verification is still pending.
        new Promise<boolean>((resolve) => {
          settle = resolve;
        })
    );

    await startArmed({ isFeedTrusted: verifier });

    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);

    emitDownloaded();
    await vi.waitFor(() => {
      expect(verifier).toHaveBeenCalledOnce();
    });

    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);

    settle?.(true);
    await vi.waitFor(() => {
      expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
    });
  });

  it("enables install-on-quit when the downloaded feed verifies", async () => {
    const { controller } = await startArmed({
      isFeedTrusted: vi.fn<FeedVerifier>(() => Promise.resolve(true)),
    });

    emitDownloaded("9.9.9");

    await vi.waitFor(() => {
      expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
    });

    expect(controller.state().ready?.version).toBe("9.9.9");
  });

  it("keeps install-on-quit off when the feed is refused", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await startArmed({
      isFeedTrusted: vi.fn<FeedVerifier>(() => Promise.resolve(false)),
    });
    emitDownloaded();
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("refused"));
    });

    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);

    warn.mockRestore();
  });

  it("re-enables install-on-quit when a later feed verifies", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const verifier = vi
      .fn<FeedVerifier>(() => Promise.resolve(false))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const { controller } = await startArmed({ isFeedTrusted: verifier });

    emitDownloaded("1.0.0");
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("refused"));
    });

    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false);

    emitDownloaded("2.0.0");
    await vi.waitFor(() => {
      expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(true);
    });

    expect(controller.state().ready?.version).toBe("2.0.0");

    warn.mockRestore();
  });

  it("degrades to no updates when the loader fails", async () => {
    mocks.app.isPackaged = true;
    vi.stubEnv("APPIMAGE", "/tmp/lounge-music.AppImage");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const controller = createUpdateController({
      isCheckOnStart: () => true,
      onChange: vi.fn<(...args: unknown[]) => unknown>(),
      openExternal: vi.fn<(url: string) => Promise<void>>(async () => {}),
      persistCheckOnStart: vi.fn<(...args: unknown[]) => unknown>(),
      repositoryUrl: "https://github.com/erikenz/lounge",
      loadUpdater: () =>
        Promise.reject(new Error("bundle missing electron-updater")),
    });

    controller.start();
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("updater could not be loaded"),
        expect.anything()
      );
    });

    // A user flipping the toggle on must not crash against a never-loaded
    // updater: the check is a no-op.
    expect(() => {
      controller.setCheckOnStart(true);
    }).not.toThrow();
    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();

    warn.mockRestore();
  });

  it("degrades to no updates when the namespace hides autoUpdater in both shapes", async () => {
    mocks.app.isPackaged = true;
    vi.stubEnv("APPIMAGE", "/tmp/lounge-music.AppImage");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const controller = createUpdateController({
      isCheckOnStart: () => true,
      onChange: vi.fn<(...args: unknown[]) => unknown>(),
      openExternal: vi.fn<(url: string) => Promise<void>>(async () => {}),
      persistCheckOnStart: vi.fn<(...args: unknown[]) => unknown>(),
      repositoryUrl: "https://github.com/erikenz/lounge",
      // SAFETY: the production bug — a namespace that carries no autoUpdater
      // in either interop shape — is not expressible in the module's types;
      // this injection is the regression test for it.
      loadUpdater: vi.fn<() => Promise<typeof import("electron-updater")>>(() =>
        Promise.resolve({} as typeof import("electron-updater"))
      ),
    });

    controller.start();
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("updater could not be loaded"),
        expect.anything()
      );
    });

    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled();

    warn.mockRestore();
  });
});
