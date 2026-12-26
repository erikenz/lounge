/**
 * What a page may ask the browser for: nothing, unless the app says otherwise.
 *
 * Electron's default is to grant every permission request, so `notifications`,
 * `geolocation` and friends are granted to the remote music page — and to every
 * frame it embeds — without the user ever seeing a dialog. This shell's privacy
 * promise is the opposite: pages are denied by default and only an entry in
 * {@link ALLOWED_PERMISSIONS} changes that.
 *
 * The allowlist is nearly empty on purpose. A future feature that genuinely
 * needs a permission has to add it here, in one visible place, and justify it
 * on its own.
 *
 * Electron-free, so the rule is unit-testable without a browser process.
 */

/**
 * Permissions the app grants to pages.
 *
 * `clipboard-sanitized-write` is the one entry: Chromium gates
 * `navigator.clipboard.writeText` behind it, and both `skip-clipboard`'s
 * copy action and the page's own share/copy-link need it. Write only — a page
 * still cannot read the clipboard.
 */
export const ALLOWED_PERMISSIONS: readonly string[] = [
  "clipboard-sanitized-write",
];

/**
 * Whether one permission request is granted.
 *
 * `permission` is a plain string: the set of names is Electron's, and one this
 * module has never heard of must fall out as "not allowed" rather than widen the
 * allowlist by accident.
 */
export const isPermissionGranted = (
  permission: string,
  allowed: readonly string[] = ALLOWED_PERMISSIONS
): boolean => allowed.includes(permission);
