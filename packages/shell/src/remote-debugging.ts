/**
 * The `LOUNGE_REMOTE_DEBUGGING_PORT` automation switch, parsed.
 *
 * Electron honors Chromium's `--remote-debugging-port` switch, but only when
 * it reaches the browser process. The `dev`/`start` scripts go through
 * electron-vite, which spawns Electron itself and drops unknown switches, so
 * passing the switch on a wrapper command line silently does nothing. This
 * flag is the supported route: the main process applies it itself, before
 * `app.whenReady`, through `app.commandLine.appendSwitch`.
 *
 * Unpackaged builds are developer builds, so they expose the port by default
 * (9222, Chromium's conventional debugging port) — the same philosophy as the
 * dev menu entries, which unpackaged builds get anyway. Packaged builds never
 * default to an open port. `LOUNGE_REMOTE_DEBUGGING` overrides the default
 * (`0` opts out of a dev build, `1` opts a packaged build in), and
 * `LOUNGE_REMOTE_DEBUGGING_PORT=<n>` names an explicit port, winning over
 * both. Any 1-65535 value works, and it must match whatever the external
 * client is configured to connect to.
 *
 * The app's own CDP interceptor (`./cdp-adapter` -> `@lounge/core`) attaches to
 * the YouTube Music page regardless: the port's external clients and the app's
 * own debugger coexist, and skipping the app's interception would leave a
 * plain dev session — a port nobody connects to — without the InnerTube wire,
 * which the store needs to learn the now-playing track (and synced lyrics
 * need the track). If Electron does refuse the app's attach because another
 * debugger already owns the target, the interceptor reports the failed attach
 * and the session idles wire-side, exactly the hand-over this flag was meant
 * to arrange — just decided by Electron at attach time, not by the flag.
 */

export interface RemoteDebuggingPlan {
  readonly connectUrl: string;
  readonly port: number;
}

/** The port `LOUNGE_REMOTE_DEBUGGING=1` binds (the scripts' default). */
export const DEFAULT_REMOTE_DEBUGGING_PORT = 9222;

const MIN_PORT = 1;
const MAX_PORT = 65_535;

/**
 * Parses the raw env value. `undefined` (flag absent) means off; an invalid
 * value throws so the caller can log it loudly and continue without debugging
 * rather than fail the whole startup over a debug flag.
 */
export const parseRemoteDebuggingPort = (
  raw: string | undefined
): RemoteDebuggingPlan | undefined => {
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const port = Number(raw);
  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    throw new Error(
      `LOUNGE_REMOTE_DEBUGGING_PORT=${raw} is not a port number between ${MIN_PORT} and ${MAX_PORT}; remote debugging stays off`
    );
  }
  return {
    connectUrl: `http://127.0.0.1:${port}/json/version`,
    port,
  };
};

export interface RemoteDebuggingInput {
  /**
   * Raw `LOUNGE_REMOTE_DEBUGGING`: `"0"` opts a dev build out of its default
   * port, `"1"` opts a packaged build in. Strictly those values, like every
   * other boolean `LOUNGE_*` switch; anything else falls through to the
   * build-type default.
   */
  readonly enabled: string | undefined;
  /** Raw `LOUNGE_REMOTE_DEBUGGING_PORT`: an explicit port wins over `enabled`. */
  readonly port: string | undefined;
  /** Packaged builds never default to an open debugging port. */
  readonly isPackaged: boolean;
}

/**
 * Resolves the switches plus the build type into one plan.
 *
 * Precedence: an explicit port always wins (it is the most specific intent);
 * then the enable switch's explicit `0`/`1`; then the build-type default —
 * on for unpackaged builds, off for packaged ones. An invalid port still
 * throws, so the caller can log it loudly and continue without debugging
 * rather than fail the whole startup over a debug flag.
 */
export const resolveRemoteDebuggingPlan = (
  input: RemoteDebuggingInput
): RemoteDebuggingPlan | undefined => {
  const explicit = parseRemoteDebuggingPort(input.port);
  if (explicit !== undefined) {
    return explicit;
  }
  let enabledExplicitly: boolean | undefined;
  if (input.enabled === "1") {
    enabledExplicitly = true;
  } else if (input.enabled === "0") {
    enabledExplicitly = false;
  }
  if (enabledExplicitly ?? !input.isPackaged) {
    return {
      connectUrl: `http://127.0.0.1:${DEFAULT_REMOTE_DEBUGGING_PORT}/json/version`,
      port: DEFAULT_REMOTE_DEBUGGING_PORT,
    };
  }
  return undefined;
};
