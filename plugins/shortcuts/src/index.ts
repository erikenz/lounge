/**
 * `shortcuts`: global media keys, routed through the transport seam.
 *
 * The component owns the whole data path: it reads three accelerators from
 * config, registers each with `ctx.keys`, and the handler asks `ctx.transport`
 * for the action. Both seams are optional, and a host without either gets no
 * bindings at all — a key that is grabbed but does nothing is worse than a key
 * that was never grabbed, and the panel says which seam is missing.
 *
 * A config change takes effect on the next enable: the config store has no
 * change subscription, and re-registering accelerators per write would be a
 * catch-up game against a UI that writes on every keystroke. Disabling the
 * plugin releases every accelerator it registered.
 */
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
} from "@lounge/plugin-kit";
import { z } from "zod";

import {
  actionFor,
  DEFAULT_NEXT,
  DEFAULT_PLAY_PAUSE,
  DEFAULT_PREVIOUS,
  readBindings,
  toBindings,
} from "./bindings";
import { renderShortcutsPanelHtml } from "./panel";

const PANEL_WIDTH = 280;
const PANEL_HEIGHT = 150;
/** Reference card for the bindings: centre-left, below ad-blocker. */
const DEFAULT_POSITION = { x: 660, y: 790 } as const;

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { keys, transport } = ctx;

  if (keys === undefined) {
    console.warn(
      "[shortcuts] host has no keyboard-shortcut seam; no keys bound"
    );
    return;
  }
  if (transport === undefined) {
    console.warn("[shortcuts] host has no transport seam; no keys bound");
    return;
  }

  const registered: string[] = [];

  for (const { accelerator, kind } of toBindings(readBindings(ctx))) {
    keys.register(accelerator, () => {
      transport.send(actionFor(kind, ctx.stateStore.get().playback.paused));
    });
    registered.push(accelerator);
  }

  return () => {
    for (const accelerator of registered) {
      keys.unregister(accelerator);
    }
  };
};

const overlay = (ctx: PluginContext): Promise<void> => {
  ctx.overlay("panel", {
    defaultPosition: DEFAULT_POSITION,
    height: PANEL_HEIGHT,
    html: renderShortcutsPanelHtml({
      bindings: readBindings(ctx),
      keysAvailable: ctx.keys !== undefined,
      transportAvailable: ctx.transport !== undefined,
    }),
    width: PANEL_WIDTH,
  });
  return Promise.resolve();
};

const plugin: PluginDefinition = {
  component,
  config: {
    schema: z.object({
      next: z.string().min(1).default(DEFAULT_NEXT),
      playPause: z.string().min(1).default(DEFAULT_PLAY_PAUSE),
      previous: z.string().min(1).default(DEFAULT_PREVIOUS),
    }),
  },
  description: "Global media keys for play/pause, next and previous.",
  id: "shortcuts",
  name: "Media shortcuts",
  overlay,
  settings: {
    fields: [
      { key: "playPause", label: "Play/Pause key", type: "string" },
      { key: "next", label: "Next track key", type: "string" },
      { key: "previous", label: "Previous track key", type: "string" },
    ],
  },
};

export default plugin;
