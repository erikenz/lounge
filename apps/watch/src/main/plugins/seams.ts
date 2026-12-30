/**
 * The app's implementations of the optional plugin seams (transport, playback,
 * notifications, global shortcuts and playback commands).
 */
import type { MainBridge, PlaybackCommand } from "@lounge/ipc";
import { SPEED_MAX, SPEED_MIN } from "@lounge/ipc";
import type { PluginContext, TransportSeam } from "@lounge/plugin-kit";
import { BrowserWindow, Notification, systemPreferences } from "electron";

import type { WatchChannels } from "../../shared/channels";
import { isTransportTarget, sendTransportCommand } from "../ipc/transport";

/**
 * Sends one `playback-command` to every live music window.
 *
 * Only the music page is targeted ({@link isTransportTarget}): an overlay is a
 * `data:` document with no `<video>` in it, so a command sent there would have
 * nowhere to land. A window destroyed mid-teardown is skipped, never thrown on.
 *
 * Exported because the app's other command entry points (MPRIS, via
 * `index.ts`) must reuse this exact delivery path rather than re-implement the
 * targeting rule.
 */
export const sendPlaybackCommand = (command: PlaybackCommand): void => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!isTransportTarget(window)) {
      continue;
    }
    try {
      window.webContents.send("playback-command", command);
    } catch (error: unknown) {
      console.warn("[lounge-watch] playback command rejected", error);
    }
  }
};

/**
 * The transport seam a plugin receives.
 *
 * No bridge (a runtime built without one, e.g. in tests) means no seam, so a
 * component sees `ctx.transport === undefined` and degrades as documented.
 */
export const createTransportSeam = (
  bridge: MainBridge<WatchChannels> | undefined
): TransportSeam | undefined => {
  if (bridge === undefined) {
    return undefined;
  }

  return {
    send: (action) => {
      // Windows are looked up per call: the music window can be reopened, and an
      // overlay closing must never leave this holding a destroyed one.
      sendTransportCommand(bridge, BrowserWindow.getAllWindows(), action);
    },
  };
};

/** Smallest/largest rate the element accepts; the wire schema clamps too. */
const clampRate = (rate: number): number => {
  if (!Number.isFinite(rate)) {
    return 1;
  }
  return Math.min(SPEED_MAX, Math.max(SPEED_MIN, rate));
};

/**
 * The playback seam a plugin receives: absolute rate and picture-in-picture.
 *
 * Both are one `playback-command` to the music window, applied by the preload to
 * the page's own `<video>` element — the same destination the volume forwarder
 * writes to, and the same window filter. Fire-and-forget by contract: the page's
 * answer (PiP can refuse without transient activation) is logged by the preload,
 * not returned here.
 */
export const createPlaybackSeam = (): NonNullable<
  PluginContext["playback"]
> => ({
  enterPip: () => {
    sendPlaybackCommand({ type: "pip" });
  },
  seek: (seconds) => {
    if (!Number.isFinite(seconds)) {
      return;
    }
    sendPlaybackCommand({ seconds: Math.max(0, seconds), type: "seek" });
  },
  setSpeed: (rate) => {
    sendPlaybackCommand({ rate: clampRate(rate), type: "speed" });
  },
});

/** The app half of the `ctx.notify` seam. */
export const createNotifySeam = (): NonNullable<PluginContext["notify"]> => ({
  show: (title, body) => {
    // Per call, not once: a desktop can gain or lose a notification service (a
    // session bus restart) while the app runs, and a plugin cannot retry.
    if (!Notification.isSupported()) {
      console.info(
        "[lounge-watch] this desktop cannot show notifications; dropping a track toast"
      );
      return;
    }
    try {
      const notification = new Notification({ body, title });
      // Nothing here holds the object: a refused toast must not become an
      // unhandled emitter error on the way out.
      notification.on("failed", (_event, error) => {
        const macHint =
          process.platform === "darwin"
            ? " (macOS notifications require a code-signed app)"
            : "";
        console.warn(`[lounge-watch] notification failed${macHint}`, error);
      });
      notification.show();
    } catch (error: unknown) {
      console.warn("[lounge-watch] notification could not be shown", error);
    }
  },
});

/** The slice of Electron's `globalShortcut` the keys seam drives. */
interface ShortcutRegistry {
  readonly register: (accelerator: string, callback: () => void) => boolean;
  readonly unregister: (accelerator: string) => void;
}

/** The app half of the `ctx.keys` seam, plus the bookkeeping teardown needs. */
interface KeyboardShortcutHost {
  /** A seam bound to one plugin, so its accelerators can be released. */
  readonly forPlugin: (pluginId: string) => NonNullable<PluginContext["keys"]>;
  /** Releases every accelerator one plugin registered. */
  readonly release: (pluginId: string) => void;
  /** Releases everything, for runtime shutdown. */
  readonly dispose: () => void;
}

/**
 * Tracks which plugin registered which accelerator, over Electron's registry.
 *
 * The tracking is what makes teardown honest: a disabled plugin's keys are
 * released even if its own disposer missed one, and shutdown releases whatever
 * is left. Registering an accelerator the desktop already holds (another app, or
 * a second plugin here) is not an error — Electron answers `false`, which is
 * logged instead of thrown.
 */
export const createKeyboardShortcutHost = (
  registry: ShortcutRegistry
): KeyboardShortcutHost => {
  const owned = new Map<string, Set<string>>();

  const unregister = (accelerator: string): void => {
    try {
      registry.unregister(accelerator);
    } catch (error: unknown) {
      console.warn(
        `[lounge-watch] shortcut "${accelerator}" could not be released`,
        error
      );
    }
  };

  let promptedForMediaAccessibility = false;
  const ensureMacMediaKeyAccessibility = (accelerator: string): void => {
    if (process.platform !== "darwin" || !accelerator.startsWith("Media")) {
      return;
    }
    try {
      if (systemPreferences.isTrustedAccessibilityClient(false)) {
        return;
      }
      if (!promptedForMediaAccessibility) {
        promptedForMediaAccessibility = true;
        systemPreferences.isTrustedAccessibilityClient(true);
      }
      console.warn(
        `[lounge-watch] "${accelerator}" needs Accessibility permission for macOS media keys: System Settings > Privacy & Security > Accessibility`
      );
    } catch (error: unknown) {
      console.warn(
        "[lounge-watch] could not check macOS Accessibility permission",
        error
      );
    }
  };

  const forPlugin = (pluginId: string): NonNullable<PluginContext["keys"]> => {
    const accelerators = owned.get(pluginId) ?? new Set<string>();
    owned.set(pluginId, accelerators);

    return {
      register: (accelerator, handler) => {
        accelerators.add(accelerator);
        ensureMacMediaKeyAccessibility(accelerator);
        try {
          if (!registry.register(accelerator, handler)) {
            console.warn(
              `[lounge-watch] shortcut "${accelerator}" is already taken or invalid`
            );
          }
        } catch (error: unknown) {
          console.warn(
            `[lounge-watch] shortcut "${accelerator}" could not be registered`,
            error
          );
        }
      },
      unregister: (accelerator) => {
        accelerators.delete(accelerator);
        unregister(accelerator);
      },
    };
  };

  const release = (pluginId: string): void => {
    const accelerators = owned.get(pluginId);
    owned.delete(pluginId);
    for (const accelerator of accelerators ?? []) {
      unregister(accelerator);
    }
  };

  return {
    dispose: () => {
      // Safe to iterate `owned` while releasing: each step deletes only the key
      // the iterator is on.
      for (const pluginId of owned.keys()) {
        release(pluginId);
      }
    },
    forPlugin,
    release,
  };
};
