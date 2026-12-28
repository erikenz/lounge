/**
 * Panel commands: the one seam between an overlay panel and its plugin.
 *
 * A panel is a `data:` document that reaches main through the IPC bridge, which
 * knows nothing about plugins: it forwards `{ pluginId, action, value }` and main
 * resolves the plugin. The plugin, in turn, owns the meaning of `action` and the
 * validity of `value` — that is what {@link PanelCommandHandler} is for.
 *
 * A handler performs exactly the config/store writes the plugin's component
 * would, so a panel button cannot invent a second, divergent data path. Anything
 * it refuses is rejected loudly (never silently ignored) so the bridge can answer
 * `{ ok: false }` with a message the caller can log.
 *
 * A plugin declares its handler as {@link PluginDefinition.handlePanelCommand}:
 * the contract lives on the definition, so the app resolves a handler from the
 * plugin it registered instead of keeping a table of its own.
 */
import type { JsonValue } from "@lounge/store";

import { PluginKitError } from "./errors";
import type { PluginContext } from "./types";

/**
 * Handles one command aimed at this plugin, with the plugin's real context.
 *
 * The return type stays `unknown` on purpose: synchronous handlers that return
 * nothing must not become Promise-returning call sites for the many existing
 * plugins that chain one handler from another. The main-process dispatcher
 * awaits whatever comes back and converts it through `toJsonValue`, so a handler
 * may return nothing, a JSON answer, or a Promise of either.
 *
 * @throws {PluginKitError} with code `invalid-command` on an unknown action or an
 * invalid value; the main-process dispatcher turns that into a bridge rejection.
 */
// oxlint-disable-next-line typescript/no-invalid-void-type -- a handler may return nothing; returning a JSON value is the optional answer path.
export type PanelCommandResult = JsonValue | void | Promise<JsonValue | void>;

export type PanelCommandHandler = (
  ctx: PluginContext,
  action: string,
  value: unknown
) => unknown;

/**
 * Rejects one panel command.
 *
 * The `never` return type is load-bearing: TypeScript treats a call to it as
 * unreachable, so a handler's validation reads as a plain guard clause and the
 * value is narrowed for the write that follows.
 */
export const rejectPanelCommand = (action: string, reason: string): never => {
  throw new PluginKitError(
    "invalid-command",
    `Panel action "${action}" was rejected: ${reason}`
  );
};
