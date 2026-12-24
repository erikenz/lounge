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
 * The package scripts enable it through `LOUNGE_REMOTE_DEBUGGING=1`, which
 * binds the default port (9222, Chromium's conventional debugging port);
 * `LOUNGE_REMOTE_DEBUGGING_PORT=<n>` overrides it. Any 1-65535 value works,
 * and it must match whatever the external client is configured to connect to.
 *
 * Chromium allows one debugger client per target. The app's own CDP
 * interceptor (`./cdp-adapter` -> `@lounge/core`) attaches to the YouTube
 * Music page at startup, so when this flag is set the app skips its own
 * interception for the session (`IntegrationCoreOptions.intercept: false`) and
 * the external client owns the page target. The external client still sees the
 * same InnerTube traffic — through its own Network domain.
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
   * Raw `LOUNGE_REMOTE_DEBUGGING`: `"1"` enables the default port. Strictly
   * `"1"`, like every other boolean `LOUNGE_*` switch.
   */
  readonly enabled: string | undefined;
  /** Raw `LOUNGE_REMOTE_DEBUGGING_PORT`: an explicit port wins over `enabled`. */
  readonly port: string | undefined;
}

/**
 * Resolves the two switches into one plan. An explicit port always wins; the
 * enable switch only fills the default port when no port is named. An invalid
 * port still throws, so the caller can log it loudly and continue without
 * debugging rather than fail the whole startup over a debug flag.
 */
export const resolveRemoteDebuggingPlan = (
  input: RemoteDebuggingInput
): RemoteDebuggingPlan | undefined => {
  const explicit = parseRemoteDebuggingPort(input.port);
  if (explicit !== undefined) {
    return explicit;
  }
  if (input.enabled === "1") {
    return {
      connectUrl: `http://127.0.0.1:${DEFAULT_REMOTE_DEBUGGING_PORT}/json/version`,
      port: DEFAULT_REMOTE_DEBUGGING_PORT,
    };
  }
  return undefined;
};
