import type { ConfigStore, WindowState } from "@lounge/store";
/**
 * Persisted window geometry: sizing defaults, debounced move/resize writes and
 * the final flush used during shutdown.
 */
import type { BrowserWindow } from "electron";

export const DEFAULT_WIDTH = 1280;
export const DEFAULT_HEIGHT = 800;
export const MIN_WIDTH = 800;
export const MIN_HEIGHT = 600;
export const GEOMETRY_DEBOUNCE_MS = 400;

interface Debounced {
  readonly schedule: () => void;
  readonly flush: () => void;
}

const debounce = (task: () => void, delayMs: number): Debounced => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const schedule = (): void => {
    cancel();
    timer = setTimeout(() => {
      timer = undefined;
      task();
    }, delayMs);
  };
  const flush = (): void => {
    if (timer === undefined) {
      return;
    }
    cancel();
    task();
  };
  return { flush, schedule };
};

export const windowOptionsFrom = (
  state: WindowState
): {
  readonly height: number;
  readonly width: number;
  readonly x?: number;
  readonly y?: number;
} => {
  const width = Math.max(MIN_WIDTH, state.width ?? DEFAULT_WIDTH);
  const height = Math.max(MIN_HEIGHT, state.height ?? DEFAULT_HEIGHT);
  if (
    Number.isInteger(state.x) &&
    Number.isInteger(state.y) &&
    state.x !== undefined &&
    state.y !== undefined
  ) {
    return { height, width, x: state.x, y: state.y };
  }
  return { height, width };
};

export const persistWindowState = (
  window: BrowserWindow,
  store: ConfigStore
): void => {
  if (window.isDestroyed()) {
    return;
  }
  const state: WindowState = {
    ...window.getNormalBounds(),
    maximized: window.isMaximized(),
  };
  try {
    store.set("window", state);
  } catch (error: unknown) {
    console.warn("[lounge-watch] could not persist window geometry", error);
  }
};

export interface WindowGeometryBinder {
  readonly bind: (window: BrowserWindow) => void;
  readonly flush: () => void;
}

export const createWindowGeometryBinder = (
  getStore: () => ConfigStore | undefined
): WindowGeometryBinder => {
  let flushGeometry: (() => void) | undefined;
  return {
    bind: (window) => {
      const geometry = debounce(() => {
        const store = getStore();
        if (store !== undefined) {
          persistWindowState(window, store);
        }
      }, GEOMETRY_DEBOUNCE_MS);
      flushGeometry = geometry.flush;
      window.on("resize", geometry.schedule);
      window.on("move", geometry.schedule);
      window.on("close", () => {
        const store = getStore();
        if (store !== undefined) {
          persistWindowState(window, store);
        }
        flushGeometry = undefined;
      });
    },
    flush: () => {
      flushGeometry?.();
    },
  };
};
