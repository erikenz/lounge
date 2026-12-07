/**
 * The plugin's config: eight key bindings, one per engine action.
 *
 * Keys live under `keymap.<action>` so the settings window writes one path per
 * field (`keymap.scrollDown`) and `ctx.set` merges it into the stored document.
 * There is no behaviour toggle: the plugin's presence IS the feature, and the
 * engine is installed (or not) on enable.
 *
 * Bindings are baked into the engine at install time, like every other plugin
 * config in this app: a changed key applies on the next disable/enable cycle.
 * The schema is the only validator of a write; {@link resolveKeymap} is the read
 * side fallback for a hand-edited file.
 */
import { z } from "zod";

import {
  DEFAULT_KEYMAP,
  resolveKeymap,
  VIM_ACTIONS,
  validateKeySequence,
} from "./keymap";
import type { KeymapOverrides, VimAction, VimKeymap } from "./keymap";

/** One action's config path (`keymap.scrollDown`), as `ctx.get` sees it. */
export const keymapPath = (action: VimAction): string => `keymap.${action}`;

/** What the plugin reads out of its own config: one complete keymap. */
export interface VimModeConfig {
  readonly keymap: VimKeymap;
}

const keyField = (action: VimAction) =>
  z
    .string()
    .superRefine((value, ctx) => {
      const problem = validateKeySequence(value);
      if (problem !== undefined) {
        ctx.addIssue({ code: "custom", message: problem });
      }
    })
    .default(DEFAULT_KEYMAP[action]);

/** Every action, defaulted: a stored config for one key still round-trips fully. */
export const configSchema = z.object({
  keymap: z.object({
    bottom: keyField("bottom"),
    focusSearch: keyField("focusSearch"),
    halfPageDown: keyField("halfPageDown"),
    halfPageUp: keyField("halfPageUp"),
    hints: keyField("hints"),
    scrollDown: keyField("scrollDown"),
    scrollUp: keyField("scrollUp"),
    top: keyField("top"),
  }),
});

/** The read side of a plugin context (`ctx.get`). */
export interface ConfigReader {
  readonly get: <T = unknown>(path: string) => T | undefined;
}

/**
 * Reads the keymap with defaults applied per action.
 *
 * A value that the schema would reject falls back to that action's default, so
 * the engine always receives eight matchable sequences.
 */
export const readConfig = (ctx: ConfigReader): VimModeConfig => {
  const overrides: KeymapOverrides = {};
  for (const action of VIM_ACTIONS) {
    const stored = ctx.get<unknown>(keymapPath(action));
    if (typeof stored === "string") {
      overrides[action] = stored;
    }
  }
  return { keymap: resolveKeymap(overrides) };
};
