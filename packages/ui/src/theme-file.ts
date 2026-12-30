/**
 * Reads and watches the app's cross-platform theme file (`theme.json` in the
 * user-data directory). The app core knows nothing about how that file is
 * produced; any desktop, script, plugin or theme manager can write it.
 */
import { existsSync, readFileSync, watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import path from "node:path";

import { DEFAULT_THEME_STATE, themeStateFromFile } from "./theme";
import type { LoungeThemeState } from "./theme";

/** The file name the app looks for inside its user-data directory. */
export const THEME_FILE_NAME = "theme.json";

export interface ReadThemeFileOptions {
  readonly warn?: (message: string) => void;
}

export interface WatchThemeFileOptions extends ReadThemeFileOptions {
  /** State already applied before the watcher starts; invalid writes keep it. */
  readonly initial?: LoungeThemeState;
}

interface ThemeFileRead {
  readonly state?: LoungeThemeState;
  readonly warning?: string;
}

/**
 * Reads a theme file without deciding what an invalid document means to the
 * caller: `state` is present for a usable theme, `warning` for an existing but
 * unusable one, and neither when the file is absent.
 */
const readThemeFileState = (filePath: string): ThemeFileRead => {
  if (!existsSync(filePath)) {
    return {};
  }
  try {
    const source = readFileSync(filePath, "utf-8");
    const state = themeStateFromFile(source);
    if (state === undefined) {
      return { warning: `theme file ${filePath} has no usable colors` };
    }
    return { state };
  } catch (error: unknown) {
    return {
      warning: `could not read theme file ${filePath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
};

/** Reads a theme file, falling back to the built-in default look. */
export const readThemeFile = (
  filePath: string,
  options: ReadThemeFileOptions = {}
): LoungeThemeState => {
  const result = readThemeFileState(filePath);
  if (result.warning !== undefined) {
    options.warn?.(result.warning);
  }
  return result.state ?? DEFAULT_THEME_STATE;
};

/**
 * Watches a theme file's directory so creates, edits, atomic replaces and
 * deletes all refresh the active theme. Returns a disposer.
 */
export const watchThemeFile = (
  filePath: string,
  onChange: (state: LoungeThemeState) => void,
  options: WatchThemeFileOptions = {}
): (() => void) => {
  const directory = path.dirname(filePath);
  const name = path.basename(filePath);
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watcher: FSWatcher;
  let lastValid: LoungeThemeState =
    options.initial ?? readThemeFile(filePath, options);

  const notify = (): void => {
    if (disposed) {
      return;
    }
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = undefined;
      if (disposed) {
        return;
      }
      const result = readThemeFileState(filePath);
      if (result.state !== undefined) {
        lastValid = result.state;
        onChange(result.state);
        return;
      }
      if (result.warning !== undefined) {
        // A partial write or malformed replace keeps the last valid theme
        // instead of flashing the built-in look.
        options.warn?.(result.warning);
        return;
      }
      if (lastValid !== DEFAULT_THEME_STATE) {
        lastValid = DEFAULT_THEME_STATE;
        onChange(DEFAULT_THEME_STATE);
      }
    }, 100);
  };

  try {
    watcher = watch(directory, { persistent: false }, (_event, filename) => {
      if (filename === null || filename === name) {
        notify();
      }
    });
    watcher.on("error", () => {
      // A removed directory just stops notifications.
    });
  } catch {
    return () => {
      // Nothing watched: the user-data directory is not available.
    };
  }

  return () => {
    disposed = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    watcher.close();
  };
};
