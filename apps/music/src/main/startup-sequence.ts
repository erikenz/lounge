/**
 * The one startup ordering rule that must never regress.
 *
 * The persisted request-blocking rules have to be registered on the music
 * session's `webRequest` BEFORE the main window's first navigation to the music
 * origin leaves the session. Plugins used to come up after the first page load,
 * so a whole start's worth of ad and tracker requests (`pagead`,
 * `googletagmanager.com`, …) escaped the `adblocker` unblocked, and a fresh
 * install — where the default plugins enable on first run — was never protected
 * on its very first load.
 *
 * This module is that ordering as code, and the seam the startup test holds:
 * plugins start first and are awaited to completion, and only then does the
 * music page load begin. A plugin startup failure propagates without loading
 * the page — `bootstrap`'s catch-all turns it into a clean quit, the same as
 * any other startup failure.
 */

export interface MusicStartupSeams {
  /**
   * Creates the plugin runtime and enables the persisted selection.
   *
   * Registering the request-blocking listeners on the session happens
   * synchronously inside (the `adblocker` component declares its patterns at
   * enable time), so the session is protected the moment this resolves.
   */
  readonly startPlugins: () => Promise<void>;
  /**
   * Loads the music origin into the main window; its first navigation is the
   * first request the session can send.
   */
  readonly loadMusicPage: () => Promise<void>;
}

export const startMusicSession = async (
  seams: MusicStartupSeams
): Promise<void> => {
  await seams.startPlugins();
  await seams.loadMusicPage();
};
