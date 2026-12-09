/**
 * Where the "changelog" button points.
 *
 * Releases are produced by pushing a `v*` tag (`.github/workflows/release.yml`),
 * so the notes for a version live at `<repository>/releases/tag/v<version>`.
 * That tag format is the one thing a wrong guess here breaks for every user at
 * once — every release note request would 404 — so the mapping is a named,
 * tested function instead of a template string assembled at a call site.
 */
export const changelogUrl = (repository: string, version: string): string =>
  `${repository.replace(/\/+$/u, "")}/releases/tag/v${version}`;
