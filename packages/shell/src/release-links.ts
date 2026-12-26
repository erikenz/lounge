/** The repository home with no trailing slash, the base for every release link. */
const repositoryBase = (repository: string): string =>
  repository.replace(/\/+$/u, "");

/**
 * Where the "changelog" button points.
 *
 * Releases are produced by pushing a `v*` tag (`.github/workflows/release.yml`),
 * so the notes for a version live at `<repository>/releases/tag/v<version>`.
 * That tag format is the one thing a wrong guess here breaks for every user at
 * once — every release note request would 404 — so the mapping is a named,
 * tested function instead of a template string assembled at a call site.
 */
export const releaseTagUrl = (repository: string, tag: string): string =>
  `${repositoryBase(repository)}/releases/tag/${tag}`;

export const changelogUrl = (repository: string, version: string): string =>
  releaseTagUrl(repository, `v${version}`);

/**
 * The Releases page: the changelog link the settings dialog always offers.
 *
 * Every published version's notes live there, including versions newer than
 * one this install can update itself to, so the link stays useful even when an
 * update check failed or this build cannot update in place.
 */
export const releasesUrl = (repository: string): string =>
  `${repositoryBase(repository)}/releases`;
