/**
 * `together`: listen to YouTube Music or watch YouTube together in a
 * peer-to-peer room.
 *
 * The main-process component owns the whole session: Trystero rooms over the
 * default public Nostr relays (with werift supplying WebRTC in Node), host
 * authority, queue and playlist handling, and playback convergence. The
 * overlay panel is a thin control surface talking to it through
 * `plugin-command`; closing the panel never tears the session down.
 */
import { randomUUID } from "node:crypto";

import { sessionCookieString } from "@lounge/innertube";
import { PluginKitError, rejectPanelCommand } from "@lounge/plugin-kit";
import type {
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  SettingsDescriptor,
} from "@lounge/plugin-kit";
import { toJsonValue } from "@lounge/store";

import {
  configSchema,
  NICKNAME_PATH,
  readConfig,
  RELAY_URLS_PATH,
  TURN_CREDENTIAL_PATH,
  TURN_URLS_PATH,
  TURN_USERNAME_PATH,
} from "./config";
import {
  renderTogetherPageScript,
  renderTogetherTeardownScript,
} from "./page-script";
import { renderTogetherPanelHtml } from "./panel";
import { createTrysteroPartyRoom } from "./room";
import { APP_ID, TogetherSession } from "./session";

export const PLUGIN_ID = "together";
export { PANEL_DOCUMENT_TITLE } from "./panel";

const PANEL_WIDTH = 380;
const PANEL_HEIGHT = 560;
const DEFAULT_PANEL_POSITION = { x: 1420, y: 160 } as const;
const COOKIE_URLS = [
  "https://music.youtube.com",
  "https://www.youtube.com",
] as const;

const settings = (): SettingsDescriptor => ({
  fields: [
    {
      key: NICKNAME_PATH,
      label: "Nickname shown in rooms",
      type: "string",
    },
    {
      key: RELAY_URLS_PATH,
      label: "Custom signaling relays (optional; comma-separated wss:// URLs)",
      type: "string",
    },
    {
      key: TURN_URLS_PATH,
      label: "TURN servers for strict NAT (optional; comma-separated URLs)",
      type: "string",
    },
    {
      key: TURN_USERNAME_PATH,
      label: "TURN username",
      type: "string",
    },
    {
      key: TURN_CREDENTIAL_PATH,
      label: "TURN credential",
      type: "string",
    },
  ],
});

interface PanelController {
  readonly ensure: (ctx: PluginContext) => void;
  readonly dispose: () => void;
  handle: ReturnType<PluginContext["overlay"]> | undefined;
  disposed: boolean;
}

const panelControllers = new WeakMap<PluginContext, PanelController>();
const sessions = new WeakMap<PluginContext, TogetherSession>();

const panelControllerFor = (ctx: PluginContext): PanelController => {
  const existing = panelControllers.get(ctx);
  if (existing !== undefined) {
    return existing;
  }
  const controller: PanelController = {
    disposed: false,
    handle: undefined,
    ensure: (target) => {
      if (controller.disposed) {
        return;
      }
      const open = controller.handle;
      if (open !== undefined) {
        open.focus();
        return;
      }
      let opened: ReturnType<PluginContext["overlay"]>;
      try {
        opened = target.overlay("panel", {
          defaultPosition: DEFAULT_PANEL_POSITION,
          height: PANEL_HEIGHT,
          html: renderTogetherPanelHtml(PLUGIN_ID),
          resizable: true,
          width: PANEL_WIDTH,
        });
      } catch (error: unknown) {
        if (
          error instanceof PluginKitError &&
          error.code === "duplicate-overlay"
        ) {
          return;
        }
        throw error;
      }
      controller.handle = opened;
      opened.onClosed(() => {
        if (controller.handle === opened) {
          controller.handle = undefined;
        }
      });
    },
    dispose: () => {
      controller.disposed = true;
      const open = controller.handle;
      controller.handle = undefined;
      try {
        open?.close();
      } catch {
        // The window may already be gone during runtime shutdown.
      }
      panelControllers.delete(ctx);
    },
  };
  panelControllers.set(ctx, controller);
  return controller;
};

const cookieStringFor = async (ctx: PluginContext): Promise<string> => {
  const readers = ctx.cookies;
  if (readers === undefined) {
    return "";
  }
  const merged = new Map<string, string>();
  for (const url of COOKIE_URLS) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- the two cookie jars are read in a deliberate order so music.youtube.com wins on shared names.
      const cookies = await readers.read(url);
      for (const cookie of cookies) {
        if (!merged.has(cookie.name)) {
          merged.set(cookie.name, cookie.value);
        }
      }
    } catch {
      // An unreadable jar simply contributes no cookies.
    }
  }
  return sessionCookieString(
    [...merged].map(([name, value]) => ({ name, value }))
  );
};

const component = (ctx: PluginContext): PluginDisposer | undefined => {
  const { inject, playback, transport } = ctx;
  if (
    inject === undefined ||
    playback === undefined ||
    playback.seek === undefined ||
    transport === undefined
  ) {
    console.warn(
      "[together] host lacks playback, transport or page-injection seams; Together is inactive"
    );
    return undefined;
  }
  const seek = playback.seek.bind(playback);
  const setSpeed = playback.setSpeed.bind(playback);
  const injectPage = inject.page.bind(inject);
  const controller = panelControllerFor(ctx);
  const session = new TogetherSession({
    appId: APP_ID,
    getCookieString: () => cookieStringFor(ctx),
    injectPage,
    joinPartyRoom: createTrysteroPartyRoom,
    makeId: () => randomUUID(),
    notifyPrompt: () => {
      controller.ensure(ctx);
    },
    playback: { seek, setSpeed },
    readConfig: () => readConfig(ctx),
    stateStore: ctx.stateStore,
    transport,
    writeNickname: (nickname) => {
      ctx.set(NICKNAME_PATH, nickname);
    },
  });
  sessions.set(ctx, session);
  void injectPage(renderTogetherPageScript()).catch(() => null);
  const unsubscribeConfig = ctx.onConfigChange(() => {
    session.updateNickname(readConfig(ctx).nickname);
  });
  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    unsubscribeConfig();
    sessions.delete(ctx);
    controller.dispose();
    void session.dispose();
    void injectPage(renderTogetherTeardownScript()).catch(() => null);
  };
};

const openPanel = (ctx: PluginContext): void => {
  panelControllerFor(ctx).ensure(ctx);
};

const handlePanelCommand: NonNullable<
  PluginDefinition["handlePanelCommand"]
> = async (ctx, action, value) => {
  const session = sessions.get(ctx);
  if (session === undefined) {
    return rejectPanelCommand(action, "Together is not active");
  }
  const result = await session.handlePanelAction(action, value);
  return toJsonValue(result);
};

const plugin: PluginDefinition = {
  capabilities: { dom: true },
  component,
  config: { schema: configSchema },
  description:
    "Listen to music or watch videos together in a private peer-to-peer room.",
  handlePanelCommand,
  id: PLUGIN_ID,
  name: "Together",
  openPanel,
  get settings() {
    return settings();
  },
};

export default plugin;
