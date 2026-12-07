/**
 * The plugin's config: what a hint match does, plus eight key bindings.
 *
 * Keys live under `keymap.<action>` so the settings window writes one path per
 * field (`keymap.scrollDown`) and `ctx.set` merges it into the stored document.
 * There is no behaviour toggle for the plugin itself: the plugin's presence IS the
 * feature, and the engine is installed (or not) on enable.
 *
 * Everything here is baked into the engine at install time, like every other
 * plugin config in this app: a changed key or hint action applies on the next
 * disable/enable cycle. The schema is the only validator of a write;
 * {@link readConfig} is the read side fallback for a hand-edited file.
 */
import { z } from "zod";

import {
  DEFAULT_KEYMAP,
  resolveKeymap,
  VIM_ACTIONS,
  validateKeySequence,
} from "./keymap";
import type { KeymapOverrides, VimAction, VimKeymap } from "./keymap";

/** What a hint label does to the element it points at. */
export const HINT_ACTIONS = ["focus", "click"] as const;

export type HintAction = (typeof HINT_ACTIONS)[number];

/** The default: focus only, which asks nothing of the page. */
export const DEFAULT_HINT_ACTION: HintAction = "focus";

/** The one non-keymap setting's config path. */
export const hintActionPath = "hintAction";

/** One action's config path (`keymap.scrollDown`), as `ctx.get` sees it. */
export const keymapPath = (action: VimAction): string => `keymap.${action}`;

/** What the plugin reads out of its own config: one complete keymap, one action. */
export interface VimModeConfig {
  readonly hintAction: HintAction;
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
  hintAction: z.enum(HINT_ACTIONS).default(DEFAULT_HINT_ACTION),
  // The keymap itself defaults too, so a document holding only `hintAction` (one
  // `ctx.set` writes exactly that path) still parses into eight bindings.
  keymap: z
    .object({
      bottom: keyField("bottom"),
      focusSearch: keyField("focusSearch"),
      halfPageDown: keyField("halfPageDown"),
      halfPageUp: keyField("halfPageUp"),
      hints: keyField("hints"),
      scrollDown: keyField("scrollDown"),
      scrollUp: keyField("scrollUp"),
      top: keyField("top"),
    })
    // `prefault` (not `default`): an absent keymap is parsed through the same
    // per-action defaults, so `{ hintAction: "click" }` still yields eight keys.
    .prefault({}),
});

/** The read side of a plugin context (`ctx.get`). */
export interface ConfigReader {
  readonly get: <T = unknown>(path: string) => T | undefined;
}

/**
 * Reads one stored value, falling back when it is not a legal hint action.
 *
 * `focus` is the fallback rather than `click`: a hand-edited config must not
 * silently turn stray hint keystrokes into real page actions.
 */
const readHintAction = (ctx: ConfigReader): HintAction => {
  const stored = ctx.get<unknown>(hintActionPath);
  return (
    HINT_ACTIONS.find((action) => action === stored) ?? DEFAULT_HINT_ACTION
  );
};

/**
 * Reads the config with defaults applied.
 *
 * A value the schema would reject falls back to the default, so the engine always
 * receives eight matchable sequences and one legal hint action.
 */
export const readConfig = (ctx: ConfigReader): VimModeConfig => {
  const overrides: KeymapOverrides = {};
  for (const action of VIM_ACTIONS) {
    const stored = ctx.get<unknown>(keymapPath(action));
    if (typeof stored === "string") {
      overrides[action] = stored;
    }
  }
  return { hintAction: readHintAction(ctx), keymap: resolveKeymap(overrides) };
};
