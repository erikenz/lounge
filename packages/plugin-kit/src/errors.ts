/**
 * Error type for the plugin framework.
 *
 * `code` is the machine-readable discriminator: registry validation, overlay
 * ownership and config validation all fail loudly instead of degrading, so a
 * broken plugin is a startup error the app can log and skip.
 */

export type PluginKitErrorCode =
  | "dependency-cycle"
  | "disposed"
  | "duplicate-id"
  | "duplicate-overlay"
  | "invalid-config"
  | "invalid-command"
  | "invalid-id"
  | "invalid-path"
  | "invalid-value"
  | "overlay-unavailable"
  | "unknown-capability"
  | "unknown-dependency"
  | "unknown-plugin";

export class PluginKitError extends Error {
  override readonly name = "PluginKitError";

  readonly code: PluginKitErrorCode;

  constructor(code: PluginKitErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
