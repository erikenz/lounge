/**
 * `adblocker`: block a conservative list of ad and tracker request patterns.
 *
 * The component declares the patterns once through `ctx.requests` and releases
 * exactly those on disable; the app owns the `session.webRequest` filter, so the
 * plugin never sees a URL. The list is static (plus one opt-in telemetry pattern),
 * which is what keeps this honest: nothing is inferred from the page, and no
 * pattern can drift onto the media path.
 *
 * The seam is optional. A host without a web-request filter gets no blocking and
 * a single warning — there is nothing for this plugin to do on its own.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { PluginKitError } from "@lounge/plugin-kit";
import { z } from "zod";

import { renderAdblockerPanelHtml } from "./panel";
import { blockedPatterns, readTelemetry, TELEMETRY_PATH } from "./patterns";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 130;
/** Opens mid-left, clear of the bottom-left volume stack. */
const DEFAULT_POSITION = { x: 660, y: 640 } as const;
/**
 * Whether the panel opens on enable. Off by default: an always-on-top panel that
 * appears on every launch covers the page the app exists to show.
 */
const AUTO_OPEN_PANEL_PATH = "autoOpenPanel";

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { requests } = ctx;

  if (requests === undefined) {
    console.warn(
      "[adblocker] host has no request-blocking seam; nothing blocked"
    );
    return;
  }

  const telemetry = readTelemetry(ctx);
  const patterns = blockedPatterns(telemetry);

  for (const pattern of patterns) {
    requests.block(pattern);
  }
  console.info(
    `[adblocker] blocking ${patterns.length} pattern(s)${telemetry ? " (including telemetry)" : ""}`
  );

  return () => {
    for (const pattern of patterns) {
      requests.unblock(pattern);
    }
  };
};

/** A duplicate-overlay rejection: the panel is already on screen. */
const isAlreadyOpen = (error: unknown): boolean =>
  error instanceof PluginKitError && error.code === "duplicate-overlay";

/**
 * Opens the panel window — the one place this plugin creates one.
 *
 * A second request while the panel is already open is not an error: the overlay
 * service refuses a duplicate window for the same name, which is the answer (the
 * panel the caller wanted is on screen), so it is swallowed here rather than
 * turning a menu click into a crash.
 */
const openPanel = (ctx: PluginContext): void => {
  const telemetry = readTelemetry(ctx);
  try {
    ctx.overlay("panel", {
      defaultPosition: DEFAULT_POSITION,
      height: PANEL_HEIGHT,
      html: renderAdblockerPanelHtml({
        count: blockedPatterns(telemetry).length,
        requestsAvailable: ctx.requests !== undefined,
        telemetry,
      }),
      width: PANEL_WIDTH,
    });
  } catch (error) {
    if (!isAlreadyOpen(error)) {
      throw error;
    }
  }
};

/** Startup: only a user who asked for the panel gets it. */
const overlay = (ctx: PluginContext): Promise<void> => {
  if (ctx.get<boolean>(AUTO_OPEN_PANEL_PATH) === true) {
    openPanel(ctx);
  }
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      [AUTO_OPEN_PANEL_PATH]: z.boolean().default(false),
      [TELEMETRY_PATH]: z.boolean().default(false),
    }),
  },
  description: "Blocks ad and tracker request patterns, never media playback.",
  id: "adblocker",
  name: "Ad blocker",
  openPanel,
  overlay,
  settings: {
    fields: [
      {
        key: TELEMETRY_PATH,
        label: "Block YouTube telemetry (not ads)",
        type: "boolean",
      },
      {
        key: AUTO_OPEN_PANEL_PATH,
        label: "Open control panel automatically",
        type: "boolean",
      },
    ],
  },
};

export default plugin;
