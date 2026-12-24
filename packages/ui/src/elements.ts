/**
 * The Lounge design system's element registrations.
 *
 * Importing this module (from the app's preload or browser entry) registers the
 * `ui-*` custom elements the system's components use. It must run before the
 * first component is created: a `document.createElement("ui-…")` that happens
 * before registration returns an inert element with no behavior.
 *
 * This module exists so the registration imports live in exactly one place —
 * the components in `./index` are deliberately registration-free, so a module
 * that only types or reads them (unit tests on Node, the app's renderer seam)
 * never touches `customElements`.
 */
import "@ui-sdk/web/combobox";
