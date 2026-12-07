/**
 * Shortcut bindings: three accelerators, read from this plugin's config.
 *
 * The config is user-editable, so every read is defensive: a missing, empty or
 * non-string value falls back to the platform's media key name. The values are
 * Electron accelerator strings, which is exactly what `ctx.keys.register`
 * expects — the plugin never sees the registry itself.
 */
import type { PluginContext, TransportAction } from "@lounge/plugin-kit";

export const PLAY_PAUSE_PATH = "playPause";
export const NEXT_PATH = "next";
export const PREVIOUS_PATH = "previous";

export const DEFAULT_PLAY_PAUSE = "MediaPlayPause";
export const DEFAULT_NEXT = "MediaNextTrack";
export const DEFAULT_PREVIOUS = "MediaPreviousTrack";

/** The three bindings, in registration order. */
export interface Bindings {
  readonly playPause: string;
  readonly next: string;
  readonly previous: string;
}

export type BindingKind = keyof Bindings;

/** One accelerator and the action it performs. */
export interface Binding {
  readonly accelerator: string;
  readonly kind: BindingKind;
}

const readAccelerator = (
  ctx: PluginContext,
  path: string,
  fallback: string
): string => {
  const stored = ctx.get<unknown>(path);
  if (typeof stored !== "string") {
    return fallback;
  }
  const trimmed = stored.trim();
  return trimmed === "" ? fallback : trimmed;
};

/** The configured bindings, defaults filled in. */
export const readBindings = (ctx: PluginContext): Bindings => ({
  next: readAccelerator(ctx, NEXT_PATH, DEFAULT_NEXT),
  playPause: readAccelerator(ctx, PLAY_PAUSE_PATH, DEFAULT_PLAY_PAUSE),
  previous: readAccelerator(ctx, PREVIOUS_PATH, DEFAULT_PREVIOUS),
});

/**
 * The transport action one binding asks for.
 *
 * Play/pause is decided at press time from the live paused state: the key is a
 * toggle, so a fixed action would be wrong half the time.
 */
export const actionFor = (
  kind: BindingKind,
  paused: boolean
): TransportAction => {
  if (kind === "playPause") {
    return paused ? "play" : "pause";
  }
  return kind;
};

/**
 * Bindings as registrations, one accelerator each.
 *
 * A duplicate accelerator keeps its FIRST action: the registry holds one handler
 * per accelerator, so registering twice would leave the second handler invisible
 * while claiming the same key.
 */
export const toBindings = (bindings: Bindings): readonly Binding[] => {
  const taken = new Set<string>();
  const result: Binding[] = [];
  const entries: readonly (readonly [BindingKind, string])[] = [
    ["playPause", bindings.playPause],
    ["next", bindings.next],
    ["previous", bindings.previous],
  ];

  for (const [kind, accelerator] of entries) {
    if (taken.has(accelerator)) {
      continue;
    }
    taken.add(accelerator);
    result.push({ accelerator, kind });
  }

  return result;
};
