/**
 * Public API of `@lounge/plugin-kit`.
 *
 * Consumed as TypeScript source (Bundler resolution), like `@lounge/core`. The
 * package never imports Electron: overlays go through an injected
 * `OverlayWindowFactory`, config through an injected `ConfigStore`.
 */

export { PluginKitError } from "./errors";
export type { PluginKitErrorCode } from "./errors";

export { rejectPanelCommand } from "./panel-command";
export type { PanelCommandHandler, PanelCommandResult } from "./panel-command";

export type {
  ComponentConfig,
  ConfigSchemaLike,
  DialogMessageOptions,
  DialogMessageType,
  DialogsSeam,
  ExtensionInstallFailure,
  ExtensionLoadFailure,
  NotifySeam,
  PageBridgeSeam,
  PageInjectSeam,
  PlaybackSeam,
  PageRequestHandler,
  PluginCapabilities,
  PluginComponent,
  PluginContext,
  PluginDefinition,
  PluginDisposer,
  PluginOverlaySetup,
  PluginPanelOpener,
  RequestBlockSeam,
  SessionCookie,
  SessionCookiesSeam,
  SettingsDescription,
  SettingsDescriptor,
  SettingsField,
  TransportAction,
  TransportSeam,
  WebExtensionLoadResult,
  WebExtensionSeam,
  WebExtensionSpec,
} from "./types";

export {
  assertKnownCapabilities,
  INJECTION_WARNING,
  injectsIntoPage,
} from "./capabilities";
export { describeSettings, readSettingsDefaults } from "./settings";

export { isStringArray } from "./guards";
export { escapeHtml, toJsonScriptLiteral } from "./html";

export {
  clampLevel,
  readStep,
  readVolume,
  roundLevel,
  VOLUME_EPSILON,
  writeVolume,
} from "./volume";

export {
  createOverlayService,
  createOverlayWindowFactory,
  openOrFocus,
  toOverlayDataUrl,
} from "./overlay";
export type {
  OverlayClosedListener,
  OverlayGeometry,
  OverlayGeometryListener,
  OverlayGeometryStore,
  OverlayHandle,
  OverlayOptions,
  OverlayService,
  OverlayServiceOptions,
  OverlayWebContentsLike,
  OverlayWindowFactory,
  OverlayWindowLike,
  OverlayWindowOptions,
} from "./overlay";

export {
  createPluginContext,
  parsePluginConfig,
  readPluginConfigDefaults,
  readPluginConfigPath,
  splitPluginConfigPath,
  toPluginConfigValue,
  writePluginConfigPath,
} from "./context";
export type { PluginContextDeps, PluginContextFactory } from "./context";

export { createPluginRegistry } from "./registry";
export type { PluginRegistry } from "./registry";

export {
  createPluginRuntime,
  ENABLED_PLUGINS_CONFIG_ID,
  readEnabledPluginIds,
} from "./runtime";
export type {
  PluginRegistryLike,
  PluginRuntime,
  PluginRuntimeOptions,
} from "./runtime";
