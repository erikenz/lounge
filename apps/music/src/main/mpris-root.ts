/**
 * `org.mpris.MediaPlayer2` — the root interface: who the player is, and the two
 * window-level actions a desktop shell offers (raise, quit).
 *
 * Everything the app has no answer for is reported as unavailable instead of
 * advertised: there is no fullscreen mode, no tracklist, no MPRIS-side window
 * management beyond raising the existing music window.
 *
 * `dbus-next` reads properties off the instance when a client calls
 * `org.freedesktop.DBus.Properties.Get`/`GetAll`, and sends the return value of
 * a signal method as that signal's body; `configureMembers` is what tells it
 * which members are what, and with which D-Bus signature.
 */

import { interface as dbusInterface } from "dbus-next";

/** Bus interface name this file implements. */
export const ROOT_INTERFACE = "org.mpris.MediaPlayer2";

const IDENTITY = "Lounge Music";
/** Name of the installed desktop file (`StartupWMClass` / packaging sets it). */
const DESKTOP_ENTRY = "lounge-music";
/** The page is a web app over https; nothing else can be opened into it. */
const SUPPORTED_URI_SCHEMES = ["https"];
/** Nothing is opened by MIME type: the page plays what YouTube Music serves. */
const SUPPORTED_MIME_TYPES: string[] = [];

/** The app actions this interface can trigger. */
export interface RootHost {
  /** Brings the music window to the front. */
  readonly raise: () => void;
  /** The app's normal quit path, shutdown included. */
  readonly quit: () => void;
}

export class MprisRootInterface extends dbusInterface.Interface {
  private readonly host: RootHost;

  readonly Identity = IDENTITY;

  readonly DesktopEntry = DESKTOP_ENTRY;

  readonly SupportedUriSchemes = [...SUPPORTED_URI_SCHEMES];

  readonly SupportedMimeTypes = [...SUPPORTED_MIME_TYPES];

  readonly CanQuit = true;

  readonly CanRaise = true;

  readonly CanSetFullscreen = false;

  readonly Fullscreen = false;

  readonly HasTrackList = false;

  constructor(host: RootHost) {
    super(ROOT_INTERFACE);
    this.host = host;
  }

  Quit(): void {
    this.host.quit();
  }

  Raise(): void {
    this.host.raise();
  }
}

MprisRootInterface.configureMembers({
  methods: { Quit: {}, Raise: {} },
  properties: {
    CanQuit: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanRaise: { access: dbusInterface.ACCESS_READ, signature: "b" },
    CanSetFullscreen: { access: dbusInterface.ACCESS_READ, signature: "b" },
    DesktopEntry: { access: dbusInterface.ACCESS_READ, signature: "s" },
    Fullscreen: { access: dbusInterface.ACCESS_READ, signature: "b" },
    HasTrackList: { access: dbusInterface.ACCESS_READ, signature: "b" },
    Identity: { access: dbusInterface.ACCESS_READ, signature: "s" },
    SupportedMimeTypes: { access: dbusInterface.ACCESS_READ, signature: "as" },
    SupportedUriSchemes: { access: dbusInterface.ACCESS_READ, signature: "as" },
  },
});
