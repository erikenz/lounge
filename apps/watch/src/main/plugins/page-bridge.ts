/**
 * Page-plugin request/event bookkeeping, one slot per plugin id.
 *
 * A plugin's component registers the methods its page script may call. The
 * handler table is also the liveness authority: a disabled plugin's component
 * has run its disposer, so its handlers are gone and the request has nowhere
 * to land — no separate enabled-flag race during activation.
 */
import type { PageBridgeSeam, PageRequestHandler } from "@lounge/plugin-kit";
import type { JsonValue } from "@lounge/store";

import type { PluginPageEvent, PluginPageRequest } from "../../shared/channels";

export interface PageBridgeHost {
  readonly clear: () => void;
  readonly dispatch: (
    request: PluginPageRequest
  ) => JsonValue | Promise<JsonValue>;
  readonly forPlugin: (pluginId: string) => PageBridgeSeam;
  readonly release: (pluginId: string) => void;
}

export const createPageBridgeHost = (options: {
  readonly sendEvent: (message: PluginPageEvent) => void;
}): PageBridgeHost => {
  const handlers = new Map<string, Map<string, PageRequestHandler>>();

  return {
    clear: () => {
      handlers.clear();
    },
    dispatch: (request) => {
      const handler = handlers.get(request.pluginId)?.get(request.method);
      if (handler === undefined) {
        throw new Error(
          `plugin "${request.pluginId}" accepts no page method "${request.method}"`
        );
      }
      return handler(request.params);
    },
    forPlugin: (pluginId) => ({
      handle: (method, handler) => {
        const table =
          handlers.get(pluginId) ?? new Map<string, PageRequestHandler>();
        handlers.set(pluginId, table);
        table.set(method, handler);
        return () => {
          const current = handlers.get(pluginId);
          if (current?.get(method) === handler) {
            current.delete(method);
          }
        };
      },
      push: (event, payload) => {
        const message: PluginPageEvent =
          payload === undefined
            ? { event, pluginId }
            : { event, payload, pluginId };
        options.sendEvent(message);
      },
    }),
    release: (pluginId) => {
      handlers.delete(pluginId);
    },
  };
};
