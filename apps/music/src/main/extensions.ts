/**
 * Unpacked Chrome extension loading: an opt-in dev/automation switch.
 *
 * No extension ships with the app. `LOUNGE_LOAD_EXTENSIONS` names one or more
 * unpacked extension directories; after `app.whenReady` each is loaded into the
 * default session, which is the session the music window uses. That is also
 * where the user's YouTube Music cookies live, so the login survives.
 *
 * Session shape matters: Electron only loads extensions into persistent
 * sessions (`loadExtension` throws on an in-memory one), and a per-launch load is
 * required — Chromium's extension registry is not restored across restarts.
 *
 * Injection scope: an extension's content scripts reach `https://` pages only
 * unless `allowFileAccess` is set, which is why the local windows (debug overlay,
 * settings) and the `data:` plugin overlays stay untouched.
 */

/** The slice of Electron's extension API this module drives. */
export interface ExtensionLoader {
  loadExtension: (path: string) => Promise<LoadedExtension>;
}

/** What the app logs about a loaded extension; the rest is unused. */
export interface LoadedExtension {
  readonly id: string;
  readonly name?: string;
  readonly version?: string;
}

/** A path that failed to load, with the reason Electron raised. */
export interface ExtensionFailure {
  readonly error: unknown;
  readonly path: string;
}

export interface ExtensionLoadResult {
  readonly failed: readonly ExtensionFailure[];
  readonly loaded: readonly LoadedExtension[];
}

/**
 * Splits the env value into candidate paths.
 *
 * Empty entries are dropped, so a trailing comma or an unset variable (`""`,
 * `undefined`) yields no paths at all, and a repeated path loads once.
 */
export const parseExtensionPaths = (spec: string | undefined): string[] => {
  if (spec === undefined) {
    return [];
  }
  const seen = new Set<string>();
  for (const raw of spec.split(",")) {
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      seen.add(trimmed);
    }
  }
  return [...seen];
};

/**
 * Loads every path in order, keeping going after a failure.
 *
 * A bad path is a configuration mistake, not a reason to refuse to start: the app
 * logs it and runs without that extension, exactly as if the flag were unset.
 */
export const loadExtensions = async (
  loader: ExtensionLoader,
  paths: Iterable<string>
): Promise<ExtensionLoadResult> => {
  const loaded: LoadedExtension[] = [];
  const failed: ExtensionFailure[] = [];
  const settled = await Promise.all(
    [...paths].map(async (extensionPath) => {
      try {
        return {
          extensionPath,
          extension: await loader.loadExtension(extensionPath),
        };
      } catch (error: unknown) {
        return { error, extensionPath };
      }
    })
  );
  for (const result of settled) {
    if ("error" in result) {
      failed.push({ error: result.error, path: result.extensionPath });
      console.error(
        "[lounge-music] extension failed to load",
        result.extensionPath,
        result.error
      );
      continue;
    }
    const { extension, extensionPath } = result;
    loaded.push(extension);
    console.info(
      "[lounge-music] extension loaded",
      extension.name ?? extension.id,
      extension.version ?? "",
      extensionPath
    );
  }
  return { failed, loaded };
};
