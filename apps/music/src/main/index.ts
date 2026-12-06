import path from "node:path";

import { app, BrowserWindow, Menu } from "electron";

/**
 * Stage 1 shell: one window that hosts YouTube Music itself.
 *
 * The renderer is the remote music.youtube.com page — there is no local
 * index.html and no injected script. Everything privileged stays in the main
 * process; the preload bridge is deliberately empty until stage 2.
 */

const APP_ID = "com.loungemusic.app";
const MUSIC_URL = "https://music.youtube.com";
// The main process is bundled to CommonJS (electron-vite's default for a
// non-ESM package), so `__dirname` is the real runtime global here.
// oxlint-disable-next-line unicorn/prefer-module
const PRELOAD_PATH = path.join(__dirname, "../preload/index.js");

/** Only same-origin music.youtube.com targets are ever loaded on request. */
const toMusicUrl = (candidate: string): string | undefined => {
  try {
    const url = new URL(candidate);
    return url.origin === MUSIC_URL ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

const loadInWindow = async (
  window: BrowserWindow,
  url: string
): Promise<void> => {
  try {
    await window.loadURL(url);
  } catch (error: unknown) {
    console.error("[lounge-music] failed to load", url, error);
  }
};

const createWindow = (): BrowserWindow => {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    autoHideMenuBar: true,
    backgroundColor: "#030303",
    webPreferences: {
      preload: PRELOAD_PATH,
      // Hard security baseline: no Node in the page, isolated world for the
      // bridge, renderer fully sandboxed. Do not relax these.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });

  // Popups are denied by default; same-origin music.youtube.com navigations are
  // steered into this window instead of an unmanaged BrowserWindow.
  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = toMusicUrl(url);
    if (target) {
      void loadInWindow(window, target);
    }
    return { action: "deny" };
  });

  return window;
};

const bootstrap = async (): Promise<void> => {
  try {
    await app.whenReady();

    await loadInWindow(createWindow(), MUSIC_URL);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void loadInWindow(createWindow(), MUSIC_URL);
      }
    });
  } catch (error: unknown) {
    console.error("[lounge-music] startup failed", error);
  }
};

app.setAppUserModelId(APP_ID);
Menu.setApplicationMenu(null);

void bootstrap();

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
