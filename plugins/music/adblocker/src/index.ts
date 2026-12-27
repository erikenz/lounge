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
import { z } from "zod";

import { blockedPatterns, readTelemetry, TELEMETRY_PATH } from "./patterns";

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { requests } = ctx;

  if (requests === undefined) {
    console.warn(
      "[adblocker] host has no request-blocking seam; nothing blocked"
    );
    return undefined;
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

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      [TELEMETRY_PATH]: z.boolean().default(false),
    }),
  },
  description: "Blocks ad and tracker request patterns, never media playback.",
  id: "adblocker",
  name: "Ad blocker",
  settings: {
    fields: [
      {
        key: TELEMETRY_PATH,
        label: "Block YouTube telemetry (not ads)",
        type: "boolean",
      },
    ],
  },
};

export default plugin;
