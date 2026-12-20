/**
 * One definition of "a document the app itself ships".
 *
 * IPC sender trust, snapshot targeting and per-window subscriptions all need
 * the same answer, and two copies had already drifted: one checked a `file:`
 * path against the renderer output, the other only checked the URL prefix. This
 * module is the strict rule, Electron-free so every caller and test shares it.
 *
 * A `file:` document must resolve inside the app's renderer output: a foreign
 * file, an escape via `..`, or a different drive is somebody else's page. A
 * `data:` document is accepted only as `text/html`, the overlay panel form
 * (`toOverlayDataUrl` in the plugin kit); anything else is a different payload.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Whether `url` is a document the app shipped: a `file:` page under
 * `rendererRoot`, or a `data:text/html` overlay panel.
 *
 * A URL that cannot be parsed, or a `file:` URL that cannot be converted to a
 * path, is never one of ours.
 */
export const isAppDocumentUrl = (
  url: string,
  rendererRoot: string
): boolean => {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol === "data:") {
    return parsed.pathname.toLowerCase().startsWith("text/html");
  }

  if (parsed.protocol !== "file:") {
    return false;
  }

  let filePath: string;

  try {
    filePath = fileURLToPath(parsed);
  } catch {
    return false;
  }

  const relative = path.relative(
    path.resolve(rendererRoot),
    path.resolve(filePath)
  );

  // `..` means "outside the renderer output" and an absolute path a different
  // drive; both are somebody else's file. An empty relative path is the root
  // directory itself, not a document.
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
};
