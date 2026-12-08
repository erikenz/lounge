/**
 * Escaping for overlay documents.
 *
 * Overlays are HTML built by string concatenation, and most of what goes into
 * them comes from YouTube metadata or user-editable config — names, titles,
 * accelerators — so it must never reach the document as markup. There is exactly
 * one copy of that escaping: three panel modules had their own, and a copy that
 * forgets an entity is an injection bug.
 */

/** The four characters that can end the surrounding text node or attribute. */
export const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
